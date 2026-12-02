# Bay Scan trouble-code descriptions

Lookup is server-side from these static files. Nothing here is generated at request time, and nothing is fetched from a paid API.

A code is described only when that exact base code is in the table for its range. A generic-range code that is missing reads `No description on file`. A manufacturer-range code that is missing from the make's table (or whose make cannot be told from the VIN or the vehicle text) reads `Manufacturer-specific code, no description on file`.

Generic ranges are P0xxx, P2xxx, P34xx–P39xx, B0xxx, C0xxx, and U0xxx (including the U01xx–U04xx network codes). Manufacturer-controlled ranges are P1xxx, P30xx–P33xx, B1xxx–B3xxx, C1xxx–C3xxx, and U1xxx–U3xxx. A generic title is never applied to a manufacturer-controlled code.

## generic.json

SAE J2012 / ISO 15031-6 titles for the generic ranges above.

- Primary list: the `GENERIC` rows in [Wal33D/dtc-database](https://github.com/Wal33D/dtc-database) (MIT), English, `is_generic = 1`, source files `p_codes`, `b_codes`, `c_codes`, and `u_codes`. Only rows whose code falls in a generic range are kept.
- Where the Delaware Division of Motor Vehicles public generic list ([dtc_list.pdf](https://dmv.de.gov/VehicleServices/inspections/pdfs/dtc_list.pdf)) has the same title aside from parentheses, that wording is used. That is what adds `(Bank 1)` and `(Bank 2)` on P0420 and P0430. Titles that disagree with the Wal33D wording are left as the Wal33D title, so a transcription error in one list does not replace the other.
- The powertrain set was checked against the public 2006 Auto Consulting / Gore Research list ([dtc_database.pdf](http://www.auto-consulting.it/dwn/dtc_database.pdf)). That PDF is not copied in where the two wordings differ.

## gm.json, ford.json, chrysler.json

Manufacturer-controlled codes only.

- [GhostTypes/dtc-codes](https://gitlab.com/GhostTypes/dtc-codes) (public JSON: `GM.json`, `Ford.json`, `Chrysler.json`). Each description is stored as published, including a second phrase joined by a semicolon when the source combined two wordings.
- Rows in those files that fall in a generic range were dropped, so P0420 stays on the generic table.
- Which file is used: the VIN's first three characters (WMI), then the vehicle make text already stored on the report or the board (`Chevrolet`, `GMC`, `Buick`, `Cadillac` → GM; `Ford`, `Lincoln`, `Mercury` → Ford; `Chrysler`, `Dodge`, `Jeep`, `Ram` → Chrysler). The WMI list is the public ISO 3780 / NHTSA assignments in `app/tech-board/bayscan-codes.ts`.

## ftb.json

ISO 14229-1 failure-type byte short names, from the public list at [PiEmbSysTech](https://piembsystech.com/list-of-dtc-ftb-fault-type-byte-with-description/). Reserved bytes are omitted. A suffix that is not in this file is not given a meaning. The base code is still looked up. `00` is in the file (`No Sub Type Information`).
