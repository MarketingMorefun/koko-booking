// Stored in Apps Script → Project Settings → Script Properties, never in
// this file (the repo is public). Must match Xano workspace variable
// SHEET_EXPORT_KEY, which BookingSheetExport checks against.
const XANO_EXPORT_KEY = PropertiesService.getScriptProperties().getProperty("XANO_EXPORT_KEY");
const XANO_EXPORT_URL = "https://x8ki-letl-twmt.n7.xano.io/api:KARDPSrJ/BookingSheetExport?key=" + XANO_EXPORT_KEY;
const MASTER_SHEET_NAME = "Booking Master";

const HEADERS = [
  "booking_id",
  "created_at",
  "status",
  "location_name",
  "date",
  "start_time_label",
  "end_time_label",
  "party_room_name",
  "customer_name",
  "customer_phone",
  "customer_email",
  "guests",
  "package_name",
  "addons_summary",
  "package_total_aud",
  "addons_total_aud",
  "grand_total_aud",
  "deposit_paid_aud",
  "balance_due_aud",
  "paid_at",
  "confirmation_email_sent_at",
  "birthday_child_gender",
  "average_age",
  "booking_notes",
  "referral_code",
  "discount_aud",
  "discount_reason",
  "location_id",
  "party_room_id",
  "package_id",
  "calendar_event_id",
  "calendar_sync_signature",
  "new_booking_email_sent",
  "entry_page",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "landing_referrer",
  "marketing_consent",
  "notify_snapshot"
];

// Matches Xano "Locations" table (id -> name)
const LOCATION_MAP = {
  1: "Town Hall - 614",
  2: "Town Hall - 505",
  3: "Burwood",
  4: "Hurstville",
  5: "Hornsby Level 4",
  6: "Haymarket",
  7: "Chatswood",
  8: "Parramatta",
  9: "North Sydney",
  10: "Bankstown",
  11: "KOKO & Cityheroes Hornsby Level 2"
};

// Matches Xano "party_rooms" table (id -> name)
const ROOM_MAP = {
  3: "Town Hall Grande",
  4: "Town Hall Max",
  5: "Burwood",
  6: "Hurstville",
  // Hornsby: both venues (Level 4 id 5, Level 2 id 11) share the two party
  // rooms on Level 2. Same name = same physical room (Xano room_group).
  7: "Party Room 2 (Level 2)",   // booked from Hornsby Level 4
  8: "Party Room 1 (Level 2)",   // booked from KOKO & Cityheroes Hornsby Level 2
  9: "Party Room 2 (Level 2)",   // booked from KOKO & Cityheroes Hornsby Level 2
  10: "Party Room 1 (Level 2)"   // booked from Hornsby Level 4
};

// Matches Xano "packages" table (id -> name)
const PACKAGE_MAP = {
  1: "KOKO Party Max",
  2: "KOKO Team Fun 60",
  3: "KOKO Team Max 100",
  5: "KOKO Party Fun",
  6: "Haymarket Package A",
  7: "Haymarket Package B",
  8: "Haymarket Package C",
  9: "Haymarket Package D",
  10: "KOKO Party Joy",
  11: "Previous Hurstville"
};

const STORE_CALENDAR_ID_MAP = {
  "Town Hall - 614": "614partykoko@gmail.com",
  "Haymarket": "haymarketparty@gmail.com",
  "Hornsby Level 4": "hbpartykoko@gmail.com",
  "Hurstville": "hvpartykoko@gmail.com",
  "Burwood": "kokoburwoodpackage@gmail.com",
  "KOKO & Cityheroes Hornsby Level 2":"hbpartykoko@gmail.com"
};

const ADDON_NAME_MAP = {
  1: "Billiards",
  4: "$30 KOKO Card",
  5: "$15 KOKO Card",
  6: "$60 KOKO Card",
  7: "60 mins Party Room",
  8: "Gift Bag",
  9: "Decoration - Fun",
  10: "Decoration - Grande",
  12: "Birthday Box"
};

function syncBookingsFromXano() {
  if (!XANO_EXPORT_KEY) {
    throw new Error("Missing Script Property XANO_EXPORT_KEY (Project Settings → Script Properties).");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(MASTER_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(MASTER_SHEET_NAME);
  }

  const existingBookingMap = getExistingBookingMap(sheet);

  const response = UrlFetchApp.fetch(XANO_EXPORT_URL, {
    method: "get",
    muteHttpExceptions: true
  });

  const statusCode = response.getResponseCode();
  const body = response.getContentText();

  Logger.log("Xano status code: " + statusCode);
  Logger.log("Xano raw body: " + body);

  if (statusCode < 200 || statusCode >= 300) {
    throw new Error("Xano API failed: " + statusCode + " " + body);
  }

  let data;

  try {
    data = JSON.parse(body);
  } catch (err) {
    throw new Error("Xano returned invalid JSON: " + body);
  }

  if (!data) {
    throw new Error("Xano returned empty/null data. Raw body: " + body);
  }

  const bookings = Array.isArray(data)
    ? data
    : Array.isArray(data.bookings)
      ? data.bookings
      : Array.isArray(data.data)
        ? data.data
        : [];

  if (!bookings.length) {
    Logger.log("No bookings found. Raw Xano response: " + body);
  }

  const rows = bookings.map(function (b) {
    const bookingId = String(b.id || "");
    const existingBooking = existingBookingMap[bookingId] || {};

    const packageTotalAud = centsToAud(b.package_total_cents);
    const addonsTotalAud = centsToAud(b.addons_total_cents);
    const grandTotalAud = centsToAud(b.grand_total_cents);

    const depositPaidAud = getDepositPaidAud(b);
    const balanceDueAud = getBalanceDueAud(b, grandTotalAud, depositPaidAud);

    return [
      bookingId,
      formatDateTimeFromTimestamp(b.created_at),
      normaliseStatus(b.status),
      LOCATION_MAP[b.location_id] || b.location_id || "",
      b.date || "",
      formatTimeFromTimestamp(b.start_ts),
      formatTimeFromTimestamp(b.end_ts),
      ROOM_MAP[b.party_room_id] || b.party_room_id || "",
      b.customer_name || "",
      formatPhone(b.customer_phone),
      b.customer_email || "",
      b.guests || "",
      PACKAGE_MAP[b.package_id] || b.package_id || "",
      formatAddons(b.addons_json),
      packageTotalAud,
      addonsTotalAud,
      grandTotalAud,
      depositPaidAud,
      balanceDueAud,
      formatDateTimeFromTimestamp(b.paid_at),
      formatDateTimeFromTimestamp(b.confirmation_email_sent_at),
      b.birthday_child_gender || "",
      b.average_age || "",
      b.booking_notes || "",
      b.referral_code || "",
      centsToAud(b.discount_cents),
      b.discount_reason || "",
      b.location_id || "",
      b.party_room_id || "",
      b.package_id || "",
      existingBooking.calendarEventId || "",
      existingBooking.calendarSyncSignature || "",
      // Grandfather bookings that already had a calendar event before this
      // column existed — otherwise the very first sync after adding this
      // feature would treat every old booking as "never emailed" and blast
      // out a backlog of [NEW BOOKING] emails for events long past. Only
      // bookings with no prior calendar event are left blank so they can
      // trigger a real first-time send in upsertCalendarEventForRow.
      existingBooking.newBookingEmailSent ||
        (existingBooking.calendarEventId ? "grandfathered (pre-existing booking)" : ""),
      b.entry_page || "",
      b.utm_source || "",
      b.utm_medium || "",
      b.utm_campaign || "",
      b.landing_referrer || "",
      b.marketing_consent === true ? "yes" : "",
      existingBooking.notifySnapshot || ""
    ];
  });

  sheet.clearContents();
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
  }

  syncCalendarEventsFromRows(sheet, rows, existingBookingMap);
}

function getExistingBookingMap(sheet) {
  const map = {};
  const values = sheet.getDataRange().getValues();

  if (!values || values.length < 2) {
    return map;
  }

  const headers = values[0];
  const bookingIdCol = headers.indexOf("booking_id");
  const locationNameCol = headers.indexOf("location_name");
  const calendarEventIdCol = headers.indexOf("calendar_event_id");
  const calendarSyncSignatureCol = headers.indexOf("calendar_sync_signature");
  const newBookingEmailSentCol = headers.indexOf("new_booking_email_sent");
  const notifySnapshotCol = headers.indexOf("notify_snapshot");
  const statusCol = headers.indexOf("status");

  if (bookingIdCol === -1) {
    return map;
  }

  for (let i = 1; i < values.length; i++) {
    const bookingId = values[i][bookingIdCol];

    if (!bookingId) {
      continue;
    }

    map[String(bookingId)] = {
      locationName: locationNameCol === -1 ? "" : values[i][locationNameCol],
      calendarEventId: calendarEventIdCol === -1 ? "" : values[i][calendarEventIdCol],
      calendarSyncSignature: calendarSyncSignatureCol === -1 ? "" : values[i][calendarSyncSignatureCol],
      newBookingEmailSent: newBookingEmailSentCol === -1 ? "" : values[i][newBookingEmailSentCol],
      notifySnapshot: notifySnapshotCol === -1 ? "" : values[i][notifySnapshotCol],
      status: statusCol === -1 ? "" : values[i][statusCol]
    };
  }

  return map;
}

function syncCalendarEventsFromBookingMaster(previousBookingMap) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(MASTER_SHEET_NAME);

  if (!sheet) {
    throw new Error("Sheet not found: " + MASTER_SHEET_NAME);
  }

  const range = sheet.getDataRange();
  const values = range.getValues();
  const displayValues = range.getDisplayValues();

  if (displayValues.length < 2) {
    Logger.log("No bookings in sheet. Cleaning up old calendar events if needed.");
    deleteRemovedBookingEvents(previousBookingMap, {});
    return;
  }

  const headers = displayValues[0];
  const index = buildHeaderIndex(headers);

  if (index.calendarEventIdCol === -1) {
    throw new Error("Missing column: calendar_event_id. Please add it to HEADERS.");
  }

  if (index.calendarSyncSignatureCol === -1) {
    throw new Error("Missing column: calendar_sync_signature. Please add it to HEADERS.");
  }

  const currentBookingMap = {};

  for (let i = 1; i < displayValues.length; i++) {
    const row = displayValues[i];
    const rawRow = values[i];
    const bookingId = String(row[index.bookingIdCol] || "");

    if (!bookingId) {
      continue;
    }

    currentBookingMap[bookingId] = {
      locationName: row[index.locationNameCol] || "",
      calendarEventId: row[index.calendarEventIdCol] || "",
      calendarSyncSignature: row[index.calendarSyncSignatureCol] || "",
      newBookingEmailSent: index.newBookingEmailSentCol === -1 ? "" : row[index.newBookingEmailSentCol] || "",
      status: row[index.statusCol] || ""
    };

    let syncResult;
    try {
      syncResult = upsertCalendarEventForRow({
        sheet: sheet,
        rowIndex: i + 1,
        row: row,
        rawRow: rawRow,
        index: index,
        previousBooking: previousBookingMap[bookingId] || null
      });
    } catch (err) {
      Logger.log("Calendar sync FAILED for booking " + bookingId + " (" + currentBookingMap[bookingId].locationName + "): " + err + " — skipping this booking, continuing with the rest.");
      continue;
    }

    if (syncResult.calendarEventId !== undefined) {
      sheet.getRange(i + 1, index.calendarEventIdCol + 1).setValue(syncResult.calendarEventId);
      currentBookingMap[bookingId].calendarEventId = syncResult.calendarEventId;
    }

    if (syncResult.calendarSyncSignature !== undefined) {
      sheet.getRange(i + 1, index.calendarSyncSignatureCol + 1).setValue(syncResult.calendarSyncSignature);
      currentBookingMap[bookingId].calendarSyncSignature = syncResult.calendarSyncSignature;
    }

    if (syncResult.newBookingEmailSent !== undefined && index.newBookingEmailSentCol !== -1) {
      sheet.getRange(i + 1, index.newBookingEmailSentCol + 1).setValue(syncResult.newBookingEmailSent);
      currentBookingMap[bookingId].newBookingEmailSent = syncResult.newBookingEmailSent;
    }
  }

  deleteRemovedBookingEvents(previousBookingMap, currentBookingMap);
}

function syncCalendarEventsFromRows(sheet, rows, previousBookingMap) {
  if (!rows.length) {
    Logger.log("No bookings in Xano response. Cleaning up old calendar events if needed.");
    deleteRemovedBookingEvents(previousBookingMap, {});
    return;
  }
  const index = buildHeaderIndex(HEADERS);

  if (index.calendarEventIdCol === -1) {
    throw new Error("Missing column: calendar_event_id. Please add it to HEADERS.");
  }

  if (index.calendarSyncSignatureCol === -1) {
    throw new Error("Missing column: calendar_sync_signature. Please add it to HEADERS.");
  }

  const currentBookingMap = {};

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const bookingId = String(row[index.bookingIdCol] || "");

    if (!bookingId) {
      continue;
    }

    currentBookingMap[bookingId] = {
      locationName: row[index.locationNameCol] || "",
      calendarEventId: row[index.calendarEventIdCol] || "",
      calendarSyncSignature: row[index.calendarSyncSignatureCol] || "",
      newBookingEmailSent: index.newBookingEmailSentCol === -1 ? "" : row[index.newBookingEmailSentCol] || "",
      status: row[index.statusCol] || ""
    };

    let syncResult;
    try {
      syncResult = upsertCalendarEventForRow({
        sheet: sheet,
        rowIndex: i + 2,
        row: row,
        rawRow: row,
        index: index,
        previousBooking: previousBookingMap[bookingId] || null
      });
    } catch (err) {
      Logger.log("Calendar sync FAILED for booking " + bookingId + " (" + currentBookingMap[bookingId].locationName + "): " + err + " — skipping this booking, continuing with the rest.");
      continue;
    }

    if (syncResult.calendarEventId !== undefined) {
      sheet.getRange(i + 2, index.calendarEventIdCol + 1).setValue(syncResult.calendarEventId);
      currentBookingMap[bookingId].calendarEventId = syncResult.calendarEventId;
    }

    if (syncResult.calendarSyncSignature !== undefined) {
      sheet.getRange(i + 2, index.calendarSyncSignatureCol + 1).setValue(syncResult.calendarSyncSignature);
      currentBookingMap[bookingId].calendarSyncSignature = syncResult.calendarSyncSignature;
    }

    if (syncResult.newBookingEmailSent !== undefined && index.newBookingEmailSentCol !== -1) {
      sheet.getRange(i + 2, index.newBookingEmailSentCol + 1).setValue(syncResult.newBookingEmailSent);
      currentBookingMap[bookingId].newBookingEmailSent = syncResult.newBookingEmailSent;
    }

    // [BOOKING CHANGED] / [BOOKING CANCELLED] store emails. Non-fatal: a
    // failed send leaves the stored snapshot as-is so it retries next run.
    if (index.notifySnapshotCol !== -1) {
      try {
        const nextSnapshot = notifyStoresOfChanges(row, index);
        if (nextSnapshot !== row[index.notifySnapshotCol]) {
          sheet.getRange(i + 2, index.notifySnapshotCol + 1).setValue(nextSnapshot);
        }
      } catch (err) {
        Logger.log("Change/cancel notification FAILED for booking " + bookingId + ": " + err);
      }
    }
  }

  deleteRemovedBookingEvents(previousBookingMap, currentBookingMap);
}

function buildHeaderIndex(headers) {
  return {
    bookingIdCol: headers.indexOf("booking_id"),
    createdAtCol: headers.indexOf("created_at"),
    statusCol: headers.indexOf("status"),
    locationNameCol: headers.indexOf("location_name"),
    dateCol: headers.indexOf("date"),
    startTimeCol: headers.indexOf("start_time_label"),
    endTimeCol: headers.indexOf("end_time_label"),
    partyRoomCol: headers.indexOf("party_room_name"),
    customerNameCol: headers.indexOf("customer_name"),
    customerPhoneCol: headers.indexOf("customer_phone"),
    customerEmailCol: headers.indexOf("customer_email"),
    guestsCol: headers.indexOf("guests"),
    packageNameCol: headers.indexOf("package_name"),
    addonsCol: headers.indexOf("addons_summary"),
    packageTotalCol: headers.indexOf("package_total_aud"),
    addonsTotalCol: headers.indexOf("addons_total_aud"),
    grandTotalCol: headers.indexOf("grand_total_aud"),
    depositPaidCol: headers.indexOf("deposit_paid_aud"),
    balanceDueCol: headers.indexOf("balance_due_aud"),
    paidAtCol: headers.indexOf("paid_at"),
    confirmationEmailSentAtCol: headers.indexOf("confirmation_email_sent_at"),
    birthdayChildGenderCol: headers.indexOf("birthday_child_gender"),
    averageAgeCol: headers.indexOf("average_age"),
    notesCol: headers.indexOf("booking_notes"),
    locationIdCol: headers.indexOf("location_id"),
    partyRoomIdCol: headers.indexOf("party_room_id"),
    packageIdCol: headers.indexOf("package_id"),
    calendarEventIdCol: headers.indexOf("calendar_event_id"),
    calendarSyncSignatureCol: headers.indexOf("calendar_sync_signature"),
    newBookingEmailSentCol: headers.indexOf("new_booking_email_sent"),
    notifySnapshotCol: headers.indexOf("notify_snapshot")
  };
}

function upsertCalendarEventForRow(context) {
  const row = context.row;
  const index = context.index;
  const previousBooking = context.previousBooking || {};

  const bookingId = row[index.bookingIdCol];
  const status = row[index.statusCol];
  const locationName = row[index.locationNameCol];
  const calendarId = STORE_CALENDAR_ID_MAP[locationName];
  const existingEventId = row[index.calendarEventIdCol] || previousBooking.calendarEventId || "";
  const existingSignature = row[index.calendarSyncSignatureCol] || previousBooking.calendarSyncSignature || "";
  const existingEmailSent = (index.newBookingEmailSentCol === -1 ? "" : row[index.newBookingEmailSentCol]) ||
    previousBooking.newBookingEmailSent || "";
  const previousLocationName = previousBooking.locationName || "";

  if (!isActiveBookingStatus(status)) {
    if (existingEventId) {
      deleteCalendarEventByLocation(previousLocationName || locationName, existingEventId);
      Logger.log("Deleted event because booking is no longer active (deposit paid / confirmed): " + bookingId);
    }

    return {
      calendarEventId: "",
      calendarSyncSignature: "",
      newBookingEmailSent: existingEmailSent
    };
  }

  if (!calendarId) {
    Logger.log("No calendar ID found for location: " + locationName);
    return {
      calendarEventId: existingEventId || "",
      calendarSyncSignature: existingSignature || "",
      newBookingEmailSent: existingEmailSent
    };
  }

  const calendar = CalendarApp.getCalendarById(calendarId);

  if (!calendar) {
    Logger.log("Cannot access calendar for location: " + locationName + " / " + calendarId);
    return {
      calendarEventId: existingEventId || "",
      calendarSyncSignature: existingSignature || "",
      newBookingEmailSent: existingEmailSent
    };
  }

  const bookingDate = row[index.dateCol];
  const startTime = row[index.startTimeCol];
  const endTime = row[index.endTimeCol];

  if (!bookingDate || !startTime || !endTime) {
    Logger.log("Missing date/start/end time for booking: " + bookingId);
    return {
      calendarEventId: existingEventId || "",
      calendarSyncSignature: existingSignature || "",
      newBookingEmailSent: existingEmailSent
    };
  }

  // From here on we have a real calendar and a real date/time, so this is
  // also the right point to decide whether the [NEW BOOKING] email still
  // needs to go out. It's tracked by its own new_booking_email_sent column,
  // deliberately decoupled from whichever calendar branch (skip/update/
  // create) runs below — so a booking whose calendar event succeeded but
  // whose email failed to send (Gmail quota, bad address, etc.) keeps
  // retrying on every future sync instead of being silently marked "done"
  // forever just because the calendar half of the job worked.
  const newBookingEmailSent = ensureNewBookingEmailSent(existingEmailSent, {
    calendarId: calendarId,
    bookingId: bookingId,
    status: status,
    depositPaid: row[index.depositPaidCol],
    balanceDue: row[index.balanceDueCol],
    locationName: locationName,
    partyRoom: row[index.partyRoomCol],
    bookingDate: bookingDate,
    startTime: startTime,
    endTime: endTime,
    customerName: row[index.customerNameCol],
    customerPhone: row[index.customerPhoneCol],
    customerEmail: row[index.customerEmailCol],
    guestCount: row[index.guestsCol],
    packageName: row[index.packageNameCol],
    addons: row[index.addonsCol],
    birthdayChildGender: row[index.birthdayChildGenderCol],
    averageAge: row[index.averageAgeCol],
    notes: row[index.notesCol]
  });

  const startDateTime = buildSydneyDateTime(bookingDate, startTime);
  const endDateTime = buildSydneyDateTime(bookingDate, endTime);

  const title = buildCalendarTitle({
    bookingId: bookingId,
    customerName: row[index.customerNameCol],
    partyRoom: row[index.partyRoomCol],
    guestCount: row[index.guestsCol],
    averageAge: row[index.averageAgeCol],
    birthdayChildGender: row[index.birthdayChildGenderCol],
    status: status,
    depositPaid: row[index.depositPaidCol],
    balanceDue: row[index.balanceDueCol]
  });

  const description = buildCalendarDescription({
    bookingId: bookingId,
    status: status,
    locationName: locationName,
    bookingDate: bookingDate,
    startTime: startTime,
    endTime: endTime,
    partyRoom: row[index.partyRoomCol],
    customerName: row[index.customerNameCol],
    customerPhone: row[index.customerPhoneCol],
    customerEmail: row[index.customerEmailCol],
    guestCount: row[index.guestsCol],
    packageName: row[index.packageNameCol],
    addons: row[index.addonsCol],
    birthdayChildGender: row[index.birthdayChildGenderCol],
    averageAge: row[index.averageAgeCol],
    notes: row[index.notesCol],
    packageTotal: row[index.packageTotalCol],
    addonsTotal: row[index.addonsTotalCol],
    grandTotal: row[index.grandTotalCol],
    depositPaid: row[index.depositPaidCol],
    balanceDue: row[index.balanceDueCol],
    createdAt: row[index.createdAtCol],
    paidAt: row[index.paidAtCol],
    confirmationEmailSentAt: row[index.confirmationEmailSentAtCol],
    locationId: row[index.locationIdCol],
    partyRoomId: row[index.partyRoomIdCol],
    packageId: row[index.packageIdCol]
  });
  const nextSignature = buildCalendarSyncSignature({
    bookingId: bookingId,
    status: status,
    locationName: locationName,
    bookingDate: bookingDate,
    startTime: startTime,
    endTime: endTime,
    partyRoom: row[index.partyRoomCol],
    customerName: row[index.customerNameCol],
    customerPhone: row[index.customerPhoneCol],
    customerEmail: row[index.customerEmailCol],
    guestCount: row[index.guestsCol],
    packageName: row[index.packageNameCol],
    addons: row[index.addonsCol],
    birthdayChildGender: row[index.birthdayChildGenderCol],
    averageAge: row[index.averageAgeCol],
    notes: row[index.notesCol],
    packageTotal: row[index.packageTotalCol],
    addonsTotal: row[index.addonsTotalCol],
    grandTotal: row[index.grandTotalCol],
    depositPaid: row[index.depositPaidCol],
    balanceDue: row[index.balanceDueCol],
    createdAt: row[index.createdAtCol],
    paidAt: row[index.paidAtCol],
    confirmationEmailSentAt: row[index.confirmationEmailSentAtCol],
    locationId: row[index.locationIdCol],
    partyRoomId: row[index.partyRoomIdCol],
    packageId: row[index.packageIdCol]
  });

  const eventLocation = "KOKO " + locationName;
  let event = null;

  if (existingEventId) {
    if (previousLocationName && previousLocationName !== locationName) {
      deleteCalendarEventByLocation(previousLocationName, existingEventId);
      event = null;
    } else {
      event = getCalendarEventSafe(calendar, existingEventId);
    }
  }

  if (event && existingSignature === nextSignature) {
    Logger.log("Skipping unchanged booking: " + bookingId);
    return {
      calendarEventId: event.getId(),
      calendarSyncSignature: nextSignature,
      newBookingEmailSent: newBookingEmailSent
    };
  }

  Logger.log("Writing to calendar " + calendarId + " for booking " + bookingId + " (" + locationName + ")");

  if (event) {
    event.setTitle(title);
    event.setDescription(description);
    event.setLocation(eventLocation);
    event.setTime(startDateTime, endDateTime);
    ensurePopupReminder(event, 30);
    Logger.log("Updated event for booking: " + bookingId);
    return {
      calendarEventId: event.getId(),
      calendarSyncSignature: nextSignature,
      newBookingEmailSent: newBookingEmailSent
    };
  }

  event = calendar.createEvent(title, startDateTime, endDateTime, {
    location: eventLocation,
    description: description
  });
  ensurePopupReminder(event, 30);

  Logger.log("Created event for booking: " + bookingId);

  return {
    calendarEventId: event.getId(),
    calendarSyncSignature: nextSignature,
    newBookingEmailSent: newBookingEmailSent
  };
}

// ============================================================
// Change / cancellation emails to the store.
//
// The [NEW BOOKING] email goes out once per booking. After that, if a
// paid booking's date, time, venue, room, guests, package or add-ons are
// edited, the store gets a [BOOKING CHANGED] email listing old → new (a
// move to another venue emails BOTH stores). If a paid booking is
// cancelled/expired/refunded, the store gets a [BOOKING CANCELLED] email.
// Small edits (notes, customer phone) don't email anyone.
//
// The last-notified state lives in the notify_snapshot column. A paid
// booking with no snapshot yet (every existing booking the first time
// this runs, and each brand-new booking) is just recorded silently — the
// [NEW BOOKING] email already covers new ones — so deploying this never
// sends a backlog.
// ============================================================

const NOTIFY_FIELDS = [
  ["location", "Location", "locationNameCol"],
  ["room", "Party Room", "partyRoomCol"],
  ["date", "Date", "dateCol"],
  ["start", "Start", "startTimeCol"],
  ["end", "End", "endTimeCol"],
  ["guests", "Guests", "guestsCol"],
  ["package", "Package", "packageNameCol"],
  ["addons", "Add-ons", "addonsCol"]
];

const CANCELLED_STATUSES = ["cancelled", "canceled", "expired", "refunded"];

function buildNotifySnapshot(row, index) {
  const snap = {};
  NOTIFY_FIELDS.forEach(function (f) {
    snap[f[0]] = safeText(row[index[f[2]]]);
  });
  return snap;
}

function parseNotifySnapshot(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

// Returns the notify_snapshot value to store for this row.
function notifyStoresOfChanges(row, index) {
  const stored = safeText(row[index.notifySnapshotCol]);
  const previous = parseNotifySnapshot(stored);
  const status = safeText(row[index.statusCol]);
  const bookingId = safeText(row[index.bookingIdCol]);

  if (isActiveBookingStatus(status)) {
    const current = buildNotifySnapshot(row, index);
    const currentText = JSON.stringify(current);

    if (!previous) return currentText; // first sighting: record, no email
    if (stored === currentText) return stored;

    const changes = NOTIFY_FIELDS
      .filter(function (f) { return safeText(previous[f[0]]) !== current[f[0]]; })
      .map(function (f) { return f[1] + ": " + (safeText(previous[f[0]]) || "-") + " → " + (current[f[0]] || "-"); });

    const stores = [current.location];
    if (previous.location && previous.location !== current.location) stores.push(previous.location);

    const subject = "[BOOKING CHANGED] #" + bookingId + " - " + current.location + " - " + current.date + " " + current.start;
    const body = [
      "A paid booking has been changed:",
      "",
      changes.join("\n"),
      "",
      "",
      "Current details:",
      ""
    ].concat(bookingDetailLines(row, index, current)).join("\n");

    const allSent = stores.every(function (store) {
      return sendStoreEmail(store, subject, body);
    });

    return allSent ? currentText : stored;
  }

  if (previous && CANCELLED_STATUSES.indexOf(status.toLowerCase()) !== -1) {
    const subject = "[BOOKING CANCELLED] #" + bookingId + " - " + safeText(previous.location) + " - " + safeText(previous.date) + " " + safeText(previous.start);
    const body = [
      "A paid booking has been cancelled (status: " + status + "). Please free up this slot:",
      "",
      ""
    ].concat(bookingDetailLines(row, index, previous)).join("\n");

    return sendStoreEmail(previous.location, subject, body) ? "" : stored;
  }

  return stored;
}

function bookingDetailLines(row, index, snap) {
  return [
    "Booking No: " + safeText(row[index.bookingIdCol]),
    "Location: " + safeText(snap.location),
    "Party Room: " + safeText(snap.room),
    "Date: " + safeText(snap.date),
    "Time: " + safeText(snap.start) + " - " + safeText(snap.end),
    "Guests: " + safeText(snap.guests),
    "Package: " + safeText(snap.package),
    "Add-ons: " + safeText(snap.addons),
    "",
    "Customer: " + safeText(row[index.customerNameCol]),
    "Phone: " + safeText(row[index.customerPhoneCol]),
    "Email: " + safeText(row[index.customerEmailCol]),
    "Notes: " + safeText(row[index.notesCol])
  ];
}

function sendStoreEmail(locationName, subject, body) {
  const to = STORE_CALENDAR_ID_MAP[locationName];

  if (!to) {
    Logger.log("No store email configured for location: " + locationName + " — skipped \"" + subject + "\"");
    return true; // nothing we can send; don't retry forever
  }

  try {
    MailApp.sendEmail({ to: to, subject: subject, body: body, name: "KOKO Booking Bot" });
    Logger.log("Sent \"" + subject + "\" to " + to);
    return true;
  } catch (err) {
    Logger.log("Failed to send \"" + subject + "\" to " + to + ": " + err);
    return false;
  }
}

function buildNewBookingEmailSubject(info) {
  return "[NEW BOOKING] #" + safeText(info.bookingId) +
    " - " + safeText(info.locationName) +
    " - " + safeText(info.bookingDate) + " " + safeText(info.startTime);
}

function buildNewBookingEmailBody(info) {
  return [
    info.status === "confirmed"
      ? "A new booking has been confirmed (paid by invoice — not paid online yet):"
      : isPaidInFull(info)
      ? "A new booking has been received (PAID IN FULL — nothing to collect on the day):"
      : "A new booking has been received (deposit paid):",
    "",
    "",
    "Booking No: " + safeText(info.bookingId),
    "Status: " + (safeText(info.status) || "deposit paid"),
    "Location: " + safeText(info.locationName),
    "Party Room: " + safeText(info.partyRoom),
    "Date: " + safeText(info.bookingDate),
    "Time: " + safeText(info.startTime) + " - " + safeText(info.endTime),
    "",
    "",
    "Customer: " + safeText(info.customerName),
    "Phone: " + safeText(info.customerPhone),
    "Email: " + safeText(info.customerEmail),
    "Guests: " + safeText(info.guestCount),
    "Package: " + safeText(info.packageName),
    "Add-ons: " + safeText(info.addons),
    "Birthday Child Gender: " + safeText(info.birthdayChildGender),
    "Average Age: " + safeText(info.averageAge),
    "Notes: " + safeText(info.notes)
  ].join("\n");
}

function ensureNewBookingEmailSent(existingValue, info) {
  // Already sent (or grandfathered as a pre-existing booking) — nothing to
  // do. This is the retry gate: leaving existingValue blank on a failed
  // send means the next sync run tries again instead of giving up forever.
  if (existingValue) {
    return existingValue;
  }

  const sent = sendNewBookingEmail(info);
  return sent ? formatDateTimeFromTimestamp(Date.now()) : "";
}

function sendNewBookingEmail(info) {
  // Same per-location Gmail address already used for the calendar sync
  // (STORE_CALENDAR_ID_MAP) — whichever store's calendar an event goes
  // into is also whichever store's inbox gets the notification email.
  if (!info.calendarId) {
    Logger.log("Skipping new-booking email, no store email configured for location: " + info.locationName);
    return false;
  }

  try {
    MailApp.sendEmail({
      to: info.calendarId,
      subject: buildNewBookingEmailSubject(info),
      body: buildNewBookingEmailBody(info),
      name: "KOKO Booking Bot"
    });
    Logger.log("Sent new-booking email for booking " + info.bookingId + " to " + info.calendarId);
    return true;
  } catch (err) {
    Logger.log("Failed to send new-booking email for booking " + info.bookingId + ": " + err);
    return false;
  }
}

function deleteRemovedBookingEvents(previousBookingMap, currentBookingMap) {
  const previousIds = Object.keys(previousBookingMap || {});

  for (let i = 0; i < previousIds.length; i++) {
    const bookingId = previousIds[i];

    if (currentBookingMap[bookingId]) {
      continue;
    }

    const previousBooking = previousBookingMap[bookingId];

    if (!previousBooking || !previousBooking.calendarEventId) {
      continue;
    }

    try {
      deleteCalendarEventByLocation(previousBooking.locationName, previousBooking.calendarEventId);
      Logger.log("Deleted stale calendar event for removed booking: " + bookingId);
    } catch (err) {
      Logger.log("Failed to delete stale event for booking " + bookingId + " (" + previousBooking.locationName + "): " + err);
    }
  }
}

function deleteCalendarEventByLocation(locationName, eventId) {
  const calendarId = STORE_CALENDAR_ID_MAP[locationName];

  if (!calendarId || !eventId) {
    return;
  }

  const calendar = CalendarApp.getCalendarById(calendarId);

  if (!calendar) {
    Logger.log("Cannot access calendar to delete event: " + locationName + " / " + calendarId);
    return;
  }

  const event = getCalendarEventSafe(calendar, eventId);

  if (!event) {
    Logger.log("Event not found while deleting: " + eventId);
    return;
  }

  event.deleteEvent();
}

function getCalendarEventSafe(calendar, eventId) {
  try {
    return calendar.getEventById(eventId);
  } catch (err) {
    Logger.log("Failed to fetch event by ID " + eventId + ": " + err);
    return null;
  }
}

function ensurePopupReminder(event, minutesBefore) {
  const reminders = event.getPopupReminders();

  if (reminders.indexOf(minutesBefore) === -1) {
    event.addPopupReminder(minutesBefore);
  }
}

function buildCalendarSyncSignature(info) {
  return JSON.stringify([
    safeText(info.bookingId),
    safeText(info.status),
    safeText(info.locationName),
    safeText(info.bookingDate),
    safeText(info.startTime),
    safeText(info.endTime),
    safeText(info.partyRoom),
    safeText(info.customerName),
    safeText(info.customerPhone),
    safeText(info.customerEmail),
    safeText(info.guestCount),
    safeText(info.packageName),
    safeText(info.addons),
    safeText(info.birthdayChildGender),
    safeText(info.averageAge),
    safeText(info.notes),
    safeText(info.packageTotal),
    safeText(info.addonsTotal),
    safeText(info.grandTotal),
    safeText(info.depositPaid),
    safeText(info.balanceDue),
    safeText(info.createdAt),
    safeText(info.paidAt),
    safeText(info.confirmationEmailSentAt),
    safeText(info.locationId),
    safeText(info.partyRoomId),
    safeText(info.packageId)
  ].concat(isPaidInFull(info) ? ["paid in full", "title v2"] : []));
}

// Paid online with nothing left to pay on the day (group "Pay in full",
// or an older booking paid in full) — more than the $50 deposit paid.
function isPaidInFull(info) {
  return info.status === "deposit paid" &&
    info.balanceDue !== "" && info.balanceDue !== null && info.balanceDue !== undefined &&
    Number(info.balanceDue) === 0 &&
    Number(info.depositPaid) > 50;
}

function buildCalendarTitle(info) {
  const paidPrefix = isPaidInFull(info)
    ? "💰[PAID IN FULL] "
    : info.status === "deposit paid"
    ? "💰[PAID] "
    : info.status === "confirmed" ? "🧾[INVOICE] " : "";

  const guestPart = info.guestCount
    ? info.guestCount + " guests"
    : "";

  const agePart = info.averageAge
    ? info.averageAge
    : "";

  const genderPart = info.birthdayChildGender
    ? info.birthdayChildGender
    : "";

  const details = [guestPart, agePart, genderPart]
    .filter(function (item) {
      return item !== "";
    })
    .join(" ");

  return paidPrefix +
    "KOKO Booking #" +
    safeText(info.bookingId) +
    " - " +
    safeText(info.customerName) +
    (info.partyRoom ? " - " + safeText(info.partyRoom) : "") +
    (details ? " - " + details : "");
}

function buildCalendarDescription(info) {
  return [
    "Booking No: " + safeText(info.bookingId),
    "Status: " + (isPaidInFull(info) ? "paid in full" : safeText(info.status)),
    "",
    "Location: " + safeText(info.locationName),
    "Party Room: " + safeText(info.partyRoom),
    "Date: " + safeText(info.bookingDate),
    "Time: " + safeText(info.startTime) + " - " + safeText(info.endTime),
    "",
    "Customer Name: " + safeText(info.customerName),
    "Phone: " + safeText(info.customerPhone),
    "Email: " + safeText(info.customerEmail),
    "Guests: " + safeText(info.guestCount),
    "Package: " + safeText(info.packageName),
    "Add-ons: " + safeText(info.addons),
    "",
    "Birthday Child Gender: " + safeText(info.birthdayChildGender),
    "Average Age: " + safeText(info.averageAge),
    "Booking Notes: " + safeText(info.notes),
    "",
    "Package Total: " + formatMoneyForCalendar(info.packageTotal),
    "Add-ons Total: " + formatMoneyForCalendar(info.addonsTotal),
    "Grand Total: " + formatMoneyForCalendar(info.grandTotal),
    (isPaidInFull(info) ? "Paid in Full: " : "Deposit Paid: ") + formatMoneyForCalendar(info.depositPaid),
    "Balance Due: " + formatMoneyForCalendar(info.balanceDue),
    "",
    "Created At: " + safeText(info.createdAt),
    "Paid At: " + safeText(info.paidAt),
    "Confirmation Email Sent At: " + safeText(info.confirmationEmailSentAt),
    "",
    "Location ID: " + safeText(info.locationId),
    "Party Room ID: " + safeText(info.partyRoomId),
    "Package ID: " + safeText(info.packageId)
  ].join("\n");
}

function buildSydneyDateTime(dateValue, timeValue) {
  const dateString = String(dateValue).trim();
  const timeString = String(timeValue).trim();

  const dateParts = dateString.split("-");
  const timeParts = timeString.split(":");

  if (dateParts.length !== 3 || timeParts.length < 2) {
    throw new Error("Invalid date/time: " + dateString + " " + timeString);
  }

  const year = Number(dateParts[0]);
  const month = Number(dateParts[1]) - 1;
  const day = Number(dateParts[2]);
  const hour = Number(timeParts[0]);
  const minute = Number(timeParts[1]);

  return new Date(year, month, day, hour, minute, 0);
}

function formatMoneyForCalendar(value) {
  if (value === null || value === undefined || value === "") {
    return "";
  }

  const str = String(value).replace("$", "").trim();
  const n = Number(str);

  if (Number.isNaN(n)) {
    return String(value);
  }

  return "$" + n.toFixed(2);
}

function safeText(value) {
  if (value === null || value === undefined) {
    return "";
  }

  return String(value);
}

function centsToAud(cents) {
  if (cents === null || cents === undefined || cents === "" || cents === "/") {
    return "";
  }

  const n = Number(cents);

  if (Number.isNaN(n)) {
    return "";
  }

  return n / 100;
}

function getDepositPaidAud(booking) {
  // Checkout payments from Nov 2026 could be saved with deposit_paid_cents 0;
  // the amount actually charged (excl. booking fee) is checkout_payment_cents.
  if ((booking.status === "deposit_paid" || booking.status === "paid") && !Number(booking.deposit_paid_cents) && Number(booking.checkout_payment_cents) > 0 && booking.payment_processed_session_id) {
    return centsToAud(booking.checkout_payment_cents);
  }

  if (booking.deposit_paid_cents !== null && booking.deposit_paid_cents !== undefined && booking.deposit_paid_cents !== "") {
    return centsToAud(booking.deposit_paid_cents);
  }

  if (booking.deposit_paid_aud !== null && booking.deposit_paid_aud !== undefined && booking.deposit_paid_aud !== "") {
    return Number(booking.deposit_paid_aud);
  }

  if (booking.status === "deposit_paid" || booking.status === "paid") {
    return 50;
  }

  return "";
}

function getBalanceDueAud(booking, grandTotalAud, depositPaidAud) {
  if (booking.balance_due_cents !== null && booking.balance_due_cents !== undefined && booking.balance_due_cents !== "") {
    return centsToAud(booking.balance_due_cents);
  }

  if (booking.balance_due_aud !== null && booking.balance_due_aud !== undefined && booking.balance_due_aud !== "") {
    return Number(booking.balance_due_aud);
  }

  if (grandTotalAud === "" || depositPaidAud === "") {
    return "";
  }

  return Math.max(grandTotalAud - depositPaidAud, 0);
}

// Bookings that hold a real slot and belong in the store calendar:
// paid online ("deposit paid") or entered manually as "confirmed" — e.g.
// school groups paying by invoice, which never go through Stripe.
function isActiveBookingStatus(status) {
  return status === "deposit paid" || status === "confirmed";
}

function normaliseStatus(status) {
  if (status === "pending_payment") {
    return "waiting payment";
  }

  if (status === "deposit_paid" || status === "paid") {
    return "deposit paid";
  }

  return status || "";
}

function formatDateTimeFromTimestamp(ts) {
  if (!ts || ts === 0) return "";

  const date = new Date(Number(ts));
  return Utilities.formatDate(date, "Australia/Sydney", "yyyy-MM-dd HH:mm:ss");
}

function formatTimeFromTimestamp(ts) {
  if (!ts || ts === 0) return "";

  const date = new Date(Number(ts));
  return Utilities.formatDate(date, "Australia/Sydney", "HH:mm");
}

function formatPhone(phone) {
  if (phone === null || phone === undefined || phone === "") return "";

  const str = String(phone);

  if (str.length === 9 && !str.startsWith("0")) {
    return "0" + str;
  }

  if (str.length === 8 && !str.startsWith("0")) {
    return "0" + str;
  }

  return str;
}

function formatAddons(addonsJson) {
  if (!addonsJson) return "";

  let addons = addonsJson;

  if (typeof addonsJson === "string") {
    try {
      addons = JSON.parse(addonsJson);
    } catch (err) {
      return addonsJson;
    }
  }

  if (!Array.isArray(addons) || !addons.length) {
    return "";
  }

  return addons
    .map(function (item) {
      const addonId = Number(item.addon_id);

      const name =
        item.addon_name ||
        item.name ||
        ADDON_NAME_MAP[addonId] ||
        "Addon ID " + item.addon_id;

      const qty = item.qty || 1;

      const option = item.option_label
        ? " - " + item.option_label
        : "";

      const total = item.line_total_cents
        ? " (" + formatMoneyForCalendar(centsToAud(item.line_total_cents)) + ")"
        : "";

      return name + option + " x " + qty + total;
    })
    .join(", ");
}

function testCalendarAccess() {
  const calendars = CalendarApp.getAllCalendars();

  calendars.forEach(function (calendar) {
    Logger.log("Calendar Name: " + calendar.getName());
    Logger.log("Calendar ID: " + calendar.getId());
    Logger.log("--------------------");
  });
}

// ============================================================
// One-time manual catch-up — NOT attached to any trigger.
//
// Run this once by hand (Apps Script editor → pick
// "backfillMissingNewBookingEmails" from the function dropdown → Run)
// after deploying the [NEW BOOKING] email feature, to send it for
// bookings that are CURRENTLY still "deposit paid" but got skipped or
// grandfathered because their calendar event already existed before this
// column was added.
//
// Deliberately scoped to status === "deposit paid" only — bookings that
// have since expired/cancelled/moved on are past and moot, so this will
// never mass-email the store about old, no-longer-relevant bookings, no
// matter how far back the sheet goes. Safe to run more than once: a row
// with a real (non-"grandfathered") timestamp already in
// new_booking_email_sent is left alone.
// ============================================================
function backfillMissingNewBookingEmails() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(MASTER_SHEET_NAME);

  if (!sheet) {
    throw new Error("Sheet not found: " + MASTER_SHEET_NAME);
  }

  const range = sheet.getDataRange();
  const displayValues = range.getDisplayValues();

  if (displayValues.length < 2) {
    Logger.log("No bookings in sheet.");
    return;
  }

  const headers = displayValues[0];
  const index = buildHeaderIndex(headers);

  if (index.newBookingEmailSentCol === -1) {
    throw new Error("Missing column: new_booking_email_sent. Run syncBookingsFromXano first so the column exists.");
  }

  let sentCount = 0;
  let skippedCount = 0;

  for (let i = 1; i < displayValues.length; i++) {
    const row = displayValues[i];
    const status = row[index.statusCol];

    if (status !== "deposit paid") {
      continue;
    }

    const alreadySent = row[index.newBookingEmailSentCol];
    const isRealSend = alreadySent && alreadySent.indexOf("grandfathered") === -1;

    if (isRealSend) {
      skippedCount++;
      continue;
    }

    const bookingId = row[index.bookingIdCol];
    const locationName = row[index.locationNameCol];
    const calendarId = STORE_CALENDAR_ID_MAP[locationName];

    const sent = sendNewBookingEmail({
      calendarId: calendarId,
      bookingId: bookingId,
      locationName: locationName,
      partyRoom: row[index.partyRoomCol],
      bookingDate: row[index.dateCol],
      startTime: row[index.startTimeCol],
      endTime: row[index.endTimeCol],
      customerName: row[index.customerNameCol],
      customerPhone: row[index.customerPhoneCol],
      customerEmail: row[index.customerEmailCol],
      guestCount: row[index.guestsCol],
      packageName: row[index.packageNameCol],
      addons: row[index.addonsCol],
      birthdayChildGender: row[index.birthdayChildGenderCol],
      averageAge: row[index.averageAgeCol],
      notes: row[index.notesCol]
    });

    if (sent) {
      sheet.getRange(i + 1, index.newBookingEmailSentCol + 1).setValue(formatDateTimeFromTimestamp(Date.now()));
      sentCount++;
      Logger.log("Backfilled new-booking email for booking " + bookingId);
    } else {
      Logger.log("Backfill FAILED to send for booking " + bookingId + " — left as-is, run this function again later to retry.");
    }
  }

  Logger.log("Backfill complete. Sent " + sentCount + " email(s), skipped " + skippedCount + " already-sent booking(s).");
}
