const fs=require("fs");
const t=fs.readFileSync(require("path").join(__dirname,"..","src","template.html"),"utf8");
const a=t.indexOf("function unesc"), b=t.indexOf("const syncFix");
const stores={"KOBE":{brands:["KOBE"]},"Haymarket":{brands:["KOKO","Cityheroes"]}};
eval(t.slice(a,b));
const sample=`Context Type: corpus_document
## Table Context
### File Name: Kobe influncer Calendar
### Sheet Name: New
### Table Range: A1:H4
### Table Sample Data:
|                             |                                                                                                                                                      |                                         |                     |                                 |           |                                                                          |             |
| :-------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------: | :-------------------------------------: | :-----------------: | :-----------------------------: | :-------: | :----------------------------------------------------------------------: | :---------: |
| InfluencerName              | Note                                                                                                                                                 | Telephone                               | Visit Date\\&Time    | Package                         | Platform  | AccountLink                                                              | DealID      |
| munchingmochis\\_            | Booking confirmed.                                                                                                                                   | munchingmochis Shirley \\+61 430 138 172 | 23/11/2026 18:00:00 | Kobe 1: $104pp BBQ Buffet for 2 | INSTAGRAM | https://www.instagram.com/munchingmochis\\_/                              | D261105-001 |
| jowyy.l （jowynoms）          | Booking confirmed.                                                                                                                                   | Jowy Leung \\+61 424 707 838             | 29/11/2026 13:00:00 | Kobe 1: $104pp BBQ Buffet for 2 | INSTAGRAM | https://www.instagram.com/jowyy.l/   https://www.instagram.com/jowynoms/ | D261106-009 |
| popgoeslouweazel            | Please check booking instructions with Marketing.                                                                                                    |                                         | 25/11/2026 00:00:00 | Kobe 1: $104pp BBQ Buffet for 2 | INSTAGRAM | https://www.instagram.com/popgoeslouweazel/                              | D261111-005 |

### Table Columns:
- 
  - range: A1:A9`;
const p=parseNewTab(sample);
console.log(p.partial, JSON.stringify(p.rows.map(r=>toVisit(r,"KOBE")),null,1));
const hm=`### Sheet Name: New
### Table Range: A1:H2
### Table Sample Data:
| | | | | | | | |
| :--: | :--: | :--: | :--: | :--: | :--: | :--: | :--: |
| InfluencerName | Note | Visit Date\\&Time | Package | Platform | AccountLink | DealID | Telephone |
| christinaxwei |  | 29/11/2026 19:00:00 | Cityheroes: 2 hours pool/mahjong + $100 Koko Card | INSTAGRAM | https://www.instagram.com/christinaxwei | D261125-003 |  |
`;
console.log(JSON.stringify(parseNewTab(hm).rows.map(r=>toVisit(r,"Haymarket"))));
