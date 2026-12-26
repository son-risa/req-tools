# Definitions and rules for the seven requirement lists

This document gives the definitions and rules for the seven requirement lists (要件 7 覧). The seven lists are: object × operation × permission, screens, settings, external systems, external object × operation, data model, and procedures. At the center is the object × operation × permission table; the five lists from screens to data model link to the table by pointing at the ids of its operations. Only procedures have an order: for each goal, a procedure states who does what, in order, by naming the ids of rows in the other six lists. External object × operation splits one row of the external systems list into objects and operations, and has the same shape as object × operation × permission.

Only rules that hold for any system are written here. The examples use EC-CUBE (4.3.1), a public OSS.

## Rules common to all lists

1. The counts of a list (rows, entries) are produced by the script that builds it. Do not write them by hand in documents or pages.
2. Do not put promise texts or promise ids in a list. The source of truth for promises is the ledger (promises.json) alone. A list has a single promise-mark column per row, which the script fills in from the ledger.
   - The mark is one of four: "あり（直）" (yes, direct), "あり（親を通して）" (yes, through the parent), "なし" (none), "要らない" (not needed). "あり（直）" means a promise names that row; "あり（親を通して）" means the linked table operation has a promise; "要らない" means there is nothing to make into a promise. In the object × operation × permission table, a link where only words of the promise text happened to match is not counted.
   - A system that has no promise ledger yet does not have the promise-mark column.
   - Rows decided as "要らない" are closed by listing each row id and its reason (English and Japanese) in one file (example: rust-idp's `site/requirements/data/no_detail.json`). The rows are not removed from the list or the page, and are not counted as link gaps. They are reported apart from rows not yet worked on (gaps). Non-functional requirement rows may go in the same file. If a listed row gets a promise, it turns red as a mismatch, and the change that adds the promise removes the row from that file.
   - The other way round, a requirement detail that names no row (an empty `from`) is closed by an object `no_row` with its reason in English and Japanese (`en`, `ja`) on the detail itself (example: rust-idp's RD-112, an assurance requirement with no list row). Without it, `facts.ts` stops with 2 when an active promise points to the detail.
3. Separate links by certainty. A link traced as a chain through the code is "確か" (confirmed); a link inferred from names or types is "見込み" (inferred). On the page, inferred links are shown as dotted tags.
4. Do not write expected Q&A as a separate source of truth for answers. One row of a list is the source of truth for the answer, and an LLM rephrases it to fit how the question is asked. Tests measure whether answers go wrong.
   - "Trial questions" that look up list row ids (questions shown to people, questions for tests) may be kept in a file separate from the lists. A question's answer is written as row ids and the evidence file:line, without copying the row's contents. A script checks that the row ids a question cites exist.
5. Numbers kept for cross-checking (such as link counts) stay inside the script and are not shown on the page.
6. Promise marks come not only from promises whose tests call an operation's entry point, but also from current promises linked to requirements that name a list row's id. External object × operation rows are read the same way. Promises that are no longer current in the ledger are removed from the marks.
7. Tools for the rules that "check that a list is sufficient" (table 20, settings 14, external 14, data 15) include four negative controls: missing (remove one), overlap (list it in two places), out of scope (a row outside the owner cites it), and ambiguous citation (it cannot be decided which of two files with the same name is meant). Count that the mutations went in before running, and on red set the exit value to 1.
8. Write "the six lists" (6 覧) only when meaning the six lists other than procedures. Write "the seven lists" (7 覧) for all seven.
9. A list records the version it was based on (repo and commit sha). When the source changes and the requirements change with it, rebuild the list and any copies made from the list.
10. In a system that has isolation units (organizations, tenants, etc.) inside one deployment, split "the whole" by breadth. Everything inside one isolation unit is "<単位>の全体" (the whole of the <unit>); what spans units is "配備の全体" (the whole deployment).
11. Table marks are judged under the production setup. For rows or cells whose value depends on the setup (such as the number of isolation units), do not split the cell value; write the setup in the condition text. The setup itself goes in the deployment-shape row of the settings list (settings rule 20).

## Object × operation × permission table

1. Requirements are written in one table. A row (parent) is one operation of the core system; beneath it (children) are the entry points that call that operation.
2. A parent row has "the pair of the object and where it is reached from" and "the operation". Where it is reached from is one of "親" (parent), "尋ねた人" (requester), "範囲" (scope), "全体" (whole), or "直接" (direct). In a system with isolation units, the whole is split into "<単位>の全体" and "配備の全体" (common rule 10).
3. The operation is decided by what changes on the object, and is written as one of the six patterns ("一覧" list, "追加" add, "取得" get, "置換" replace, "更新" update, "削除" delete) or as a kept verb.
4. Something that can be undone by the reverse operation just by changing fields is an update; something that changes nothing is a get.
5. Something that links two objects (an intermediate object) gets its own row; linking and unlinking are the add and delete of that row.
6. Keep a verb only when it fits one of these: it creates another object, sends something outside, cannot be undone, is allowed to different people than update, or is a procedure of several steps. The words are 9 general words plus words the product adds, with the original wording written beneath.
7. For an object of which there is only one (an object without an id), list and add are "該当しない" (not applicable).
8. Entry points are divided by the kind of door through which the core is called (examples: API routes, AI tools, component screens, operations tools (CLI), internal triggers), and each child row states "呼ぶ先" (what it calls). A screen is placed under the operation it calls. Operations tools means the commands typed by the deployment's operators.
9. An operation with no entry point gets a tag. Choose the tag from the settings' marks; if there are no marks, use "実装なし（機能の欠け）" (not implemented: missing feature) or "内部のきっかけで動く（時間・起動・AI の回の中・すべての道にかかる門）" (runs on an internal trigger: time, startup, inside an AI turn, a gate over all routes). The script stops on a row that has no tag and only a note (status).
10. The permission columns are pairs of "who" and "relationship to the object". Decide who and relationship from the actual roles of the system, and write their meanings in the legend (example: in EC-CUBE, who is system administrator, store owner, member, or non-member).
    - A who with no relationship to objects (mechanisms that run on internal triggers, deployment operators, etc.) gets a single column not split by relationship.
    - An administrator acting on behalf of someone (impersonation) is counted as "the person acted for", not in the administrator column. The administrator column is the judgment for calls the administrator makes as themselves. Routes reached by acting on behalf are written in that row's condition text. Likewise, cases where identity on one surface changes the judgment on another (acting on behalf, an administrator viewing the storefront while still an administrator, etc.) are written in that row's condition text.
11. For a who that acts at someone's request (an AI, etc.), write whether it borrows the requester's relationship.
12. Relationships are decided from intermediate objects and object fields. Do not make a relationship column that the table cannot name.
13. A cell value is one of "可" (allowed), "断" (refused), "条件つき" (conditional), "該当しない" (not applicable), "口無し" (no door), or "未確認" (unconfirmed), and is never blank.
    - "該当しない" is when the operation has no meaning for that who; "口無し" is when it has meaning but there is no route by which that who can call it (example: a shopper who is not signed in viewing their own order). Rule 9's "実装なし" is used when no who has a route to the operation; "口無し" is used when only some who columns have no route.
14. "条件つき" is written as a setting name or an object field value.
15. When refusing, write separately whether it is invisible (does not appear in lists) or visible but refused.
16. Permissions are written on the parent row. Only when they differ by entry point, write "入口で違う" (differs by entry point) on the parent, and give values on the children that differ.
17. For objects to which relationships can be added later (sharing, invitations, adding members), the row of the adding operation states who may add.
18. A gate over all rows (freezes, allow lists, etc.) is written once outside the table, with marks on the rows it applies to. Name the rows the gate does not apply to.
19. Find gaps by applying the six OAS patterns and the nine many-to-many patterns to each object, and sort them into: already present, new gap, missed in the table, not applicable.
20. The table is checked as sufficient when every entry point of the core (API routes, AI tools, etc.) appears exactly once as a child, every operation appears exactly once as a parent, and each "可" and "断" is linked to the core's authorization code (file:line) or to a test. Health checks, receivers for calls from outside, and relay-only routes are listed outside the table.
21. A parent row has the "約束" (promise) mark (common rule 2).
22. A parent row has "画面から" (from screens), holding the ids of the screens and menus that call the operation. An operation no screen calls leaves it empty. The script builds this column from the screen list's "呼ぶ操作" (operations called) and "行き先" (destination); it is not written by hand.
23. A child row has "効く設定" (settings that apply). Write the ids of the settings whose target in the settings list is "①入口" (entry) and which change whether that route is let through or refused. Cell values are the values when settings are at their defaults. Each tag carries the setting name, when it applies, before → after, "確か"/"見込み", and evidence. Do not show this on parent rows.
    - Table marks are judged under the production setup; other settings take their default values.
24. In a child row's entry point column, add the external systems that route calls, by their ids in the external systems list.
25. In a product where the key that decides permission (URL prefix, route name, role, etc.) has a different shape from the business unit, parent rows get a "塞ぐ鍵" (blocking key) column stating which key makes that row refused. How keys are matched (prefix, regular expression, exact match) is written once outside the table. Name the rows where the business name and the key diverge (example: a route that is an order operation but sits under the shipping prefix).
26. When updating a state field moves another object (side effects on stock, points, etc.), add, apart from the update row, a row whose who column is "仕組み" (mechanism). Write for each transition what moves on which transition and on which transition it is restored, and link it from the rows of the operations that cause it. When transitions or side effects are written in a settings file, use that file:line as evidence. Rule 4's "can be undone by the reverse operation" does not apply when undoing moves another object.
27. Extension points (event names, replacement hooks, and other places where outside code adds behavior to the core) are not counted as entry points; list them outside the table. For each extension point, write the file:line where it fires, and name those the core never fires. State at the head of the table that behavior added through extension points lies outside the table.

## Screen list

How it differs from the table: the table is built on two axes (object × operation), so an empty cell is directly a candidate gap. The screen list is a tree on one axis (screens), so gaps are found as "operations no screen calls" and "screens that cannot be reached from anywhere".

1. A row is one screen or one menu item.
2. Rows are divided by surface (example: user screens, admin screens, entry and sign-in screens, chat, email, AI text).
3. Screens are written as a tree. A menu item states the screen it sits in (parent) and its destination (rule 13).
4. A screen row states the core operations that the screen calls, by table id.
5. Rule 4 is built from the table's "component screen" entry points, so the table and the screen list do not count the same thing twice.
6. Conditions for a screen to appear (roles, feature flags) are written as a flag name or an object field value.
7. Who may operate is not copied to screens; refer to the table's permissions.
8. Compare with the table, and name places where a screen appears but the operation is refused, and places where the operation is allowed but there is no screen.
9. Screen-only operations that do not call the core are written paired with the table's "呼ぶ先 未確認" (callee unconfirmed).
10. Operations on surfaces people use appear on some screen row. Those that do not get a reason, "AI だけ" (AI only) or "API だけ" (API only).
11. Every screen can be reached from a menu. A screen that cannot be reached gets the tag "リンクで直接開く" (opened directly by link).
12. Wording (translation) is left to other rules and is not written here.
13. A menu row states "行き先" (destination). The destination is one of these four.
    - 移る (go to): the id of the screen it opens
    - 操作 (operation): the id of the core operation it calls (a table parent)
    - 画面の中だけ (within the screen only): sends no request to the core; only opens, copies, or saves locally within the screen
    - 表に無い (not in the table): pressing it makes the core act, but the table has no row for that operation. Write in one sentence what happens and add the evidence file:line
14. The tree has three levels. Level 1 is the surface's entry (the outermost frame), level 2 is screens and menus, and level 3 is menus only. Do not put screens at level 3.
15. A menu item is a place where pressing it moves to another screen, runs a core operation, or changes something within the screen. Include not only the left navigation but also right-click items, card buttons, and filter tabs. Most buttons inside a screen are not made menu rows but are put in the screen row's "呼ぶ操作" (operations called).
16. A menu whose destination is "表に無い" stays until it is decided either to add a row to the table or to write the reason for keeping it outside the table.

## Settings list

How it differs from the table: the table is built on two axes (object × operation), so an empty cell is directly a candidate gap. The settings list is a sequence on one axis (settings), and location, scope, and who changes it are mostly fixed per row (for the environment, the whole deployment and the operator; for admin-screen settings, the organization's administrator), so gaps are found as "settings with no way to change them" and "overlaps whose priority cannot be named".

1. A row is one setting (one environment variable, one settings-file field, one DB setting).
2. A row has the columns name, location, kind, scope, who changes it, way to change it, default, where it is read, and effect. In addition it has the columns promise (common rule 2), target (rule 15), where it applies (rules 16 and 17), external (rule 19), and parent.
3. Location is one of "環境" (environment), "設定 file" (settings file), or "DB"; for a DB setting, add where it comes from (admin-screen setting, feature flag, personal setting, table object, etc.). In apps that run on a device, add "端末" (device: device settings such as UserDefaults, OS settings, OS permissions, launch arguments) ("Building for apps that run on a device"). In hook-driven gates, add "plugin の file" (plugin file: settings included in the shipped package, which the embedding product replaces) ("Building for hook-driven gates").
4. Scope is one of "配備全体" (whole deployment), "組織" (organization), "範囲" (scope), or "個人" (individual); for "範囲", write how it combines with the organization's value (floor, ceiling, override, on if either is on). The scope of a setting stored on the device is "端末" (device). In hook-driven gates, scope is one of "入れた先の全体" (everything it is installed into), "repo（木）" (repo (tree)), or "1 つの会話" (one conversation).
5. Who changes it is one of "運用者" (operator), "組織の管理者" (organization administrator), "本人" (the person themselves), or "変えられない" (cannot be changed); for a DB setting, take it from the table's permissions (the parent row of the operation that changes it). In a system where the who columns of the object × operation × permission table have no "本人" (because the person is split into columns, such as before and after sign-in), do not write "本人"; write the name of the column where the changing operation is allowed. When several columns are allowed (it can be changed both before and after sign-in, etc.), write all the column names joined with "・" (example: サインイン前の人・サインインした利用者, i.e. person before sign-in and signed-in user). The procedure check (procedure rule 9) matches a step's who against the setting's who by name, and passes if any of the listed names matches. Grouping words (such as "どちらでも" (either)) are not made, because they could no longer be matched by name. In hook-driven gates, who is one of "人" (person), "組み込む製品" (embedding product), or "変えられない" (cannot be changed), and a setting the AI cannot change (such as an environment variable that the AI's commands cannot reach in the gate's process) is written as such. A setting the AI can change is named with the tag "AI が外せる" (the AI can remove it), because the protection can be removed by the AI's hand. The tag may also be put on personal settings that the AI's tools can change (settings of products that are not hook-driven gates).
6. Way to change it is written as admin screen, user screen, or API route, by table parent id; for a setting with no way to change it, write how to change it, such as "無し（env を直して立て直す）" (none: fix the env and redeploy).
7. Default is the value written on the line that reads the setting; if that line has none, write "読み口の行に無し" (not on the reading line).
8. Where it is read is a file:line in the current tree; do not use lines borrowed from another tree.
9. Effect states in one sentence what changes; do not write secret values.
10. Settings with the same meaning in two or more locations are grouped as one overlap, with the priority order ("DB が勝つ" DB wins, "環境が勝つ" environment wins, "両方要る" both needed, "並んで効く" both apply side by side) and the evidence file:line.
11. When another tool makes environment variables from settings-file fields, include it in the overlaps and write the priority as "設定 file から作る" (made from the settings file).
12. Things written to the same location by two or more routes are named apart from overlaps.
13. Readers whose name is decided at run time and readers in places that cannot be opened are listed under "読めなかったもの" (could not be read).
14. The list is checked as sufficient when every reader of the system's settings (environment variables, settings-file fields, DB settings) appears in the list exactly once, and every parent id written in way to change it exists in the table.
15. "効き先" (target) is exactly one of the following four, with "確か"/"見込み" added.
    - ①入口 (entry): changes whether a table route is let through or refused
    - ②結果 (result): leaves the route open and changes the result of what ran (size, wait time, content, etc.)
    - ③つなぎ先 (connection): an external system's destination, key, or credentials
    - ④土台 (foundation): the base the core runs on (URL routes, relay targets, how it starts, etc.)
    - Before writing ①入口, confirm at the reader that it takes effect on the route side (the core's judgment). A setting that only shows or hides screen components while the route stays open is not ①入口; give it the tag "見た目だけ" (appearance only) and write the ids of the routes left open in "効く所" (where it applies).
16. For a ①入口 setting, "効く所" holds the ids of the table routes (child rows) it narrows, with when it applies, before → after, and evidence. On the table side, the same link appears as "効く設定" (table rule 23). A ①入口 setting that narrows no route gets the reason it narrows none.
17. For a ②結果 setting, "効く所" states in one sentence where it applies. For ③ and ④, "効く所" is left empty. ③ is linked through the external systems list's "有効にする設定" (enabling settings).
18. Promises are not written one per row. Cover each column (default, effect, priority, who changes it) with a table-wide promise that goes over all rows, and get red from mutations that change one row's default or reverse a priority.
19. The "外部" (external) column states the external systems the setting applies to, by their ids in the external systems list.
20. Put the "配備の形" (deployment shape: OS, language and framework versions, how it runs, number of instances) in a settings row. Whether a vulnerability applies is sometimes decided by this row rather than by routes, so make it answerable as a requirement. Its location is "配備" (deployment: a fourth location added to rule 3's environment, settings file, and DB, used only for this row), and its target is ④土台. Deployment procedures (migration, canary, how releases proceed) are not made this row but are placed as a branch of the requirement tree (the first item in "Things kept outside the lists").

## External systems list

How it differs from the table: the table has core operations as rows. The external systems list has outside counterparts as rows, and links to the table by pointing at parent ids. A category × system table would have many overlapping names and most of its cells would be "－", so each system is one row.

1. A row is one external system; its category (AI provider, personal connection, receiver, etc.) is written in the row's "用途" (purpose).
2. Systems are divided by the counterpart service that holds its own set of keys and settings; even within the same company, a different set is a different row.
3. Kind is "外部の相手" (external counterpart) or "基盤" (infrastructure); what supports the core's records, deployment, metrics, etc. is "基盤".
4. Direction is one of "出る" (outbound), "受ける" (inbound), or "両方" (both); for inbound, write how it is verified (signature).
5. The authentication form is chosen from OAuth, key, signature, and none; when it differs by purpose, list them side by side.
6. On whose authority it is called is written as one of "組織" (organization: the company's key), "本人" (the person: their own connection), or "配備" (deployment: the environment's key). This column decides whose costs, usage quota, and records the calls fall on.
7. Enabling settings are written by setting name, using the same names as the settings section.
8. Core operations that call it are written by table parent id; for things every operation passes through (DB, error reporting, etc.), write "すべての親（横断）" (all parents (cross-cutting)).
9. Relay routes are written as the file:line where they leave the core for the outside; exits that exist only outside the core (development tools, distribution scripts, etc.) are named separately as "本体の外" (outside the core).
10. How it looks when the counterpart stops is written as "断" (refused), "待つ" (waits), or "黙って落ちる" (fails silently); for those that fail silently, add where the failure is swallowed (file:line).
11. When there is a gate inside the core that narrows outbound communication, write it once as a gate outside the table (table rule 18), not on system rows.
12. An exit whose destination is decided by a setting or argument is put on some row together with the name of the setting that decides the destination; one that cannot be put on a row is named "結べない" (cannot be linked).
13. Dependencies that do not talk to the outside (screen components, parsing components, etc.) are not put on this list but on a separate component list.
14. The list is checked as sufficient when every outward door of the core appears exactly once among system rows, components, and outside the core; every exit whose destination is a value is matched in full; and every linked parent id exists in the table.

## External object × operation list

The external systems list has one system per row. So it cannot state what the core reads, creates, or deletes in the external system, or under whose authority. This table refines the external systems list by one level, and is the source of truth for answering questions about how an external system works. What it answers is what the core does to the external system; it does not cover behavior inside the external service.

1. A row is one external object (an email message, a calendar event, a chat message, an issue, etc.) × one operation (list, get, add, update, delete, send, receive, etc.).
2. A row has the columns external system (an id in the external systems list), external object, operation, calling tool, core gate, external gate, destination, and "確か"/"見込み".
3. Calling tool is the core-side entry point (AI tool name, API route, cron, webhook receiver), written as file:line.
4. Core gate states the judgment that allows or stops the call (permission, setting, role), linked to a table parent id.
5. External gate states whose token is used for the call (organization key, the person's OAuth, mechanism), the scopes required, and the permissions needed on the external side.
6. Destination states the core object the result goes into and the sharing scope there (the person only, participants, organization, etc.). If the result goes nowhere, write "入らない" (not stored).
7. A counterpart decided at run time by the tool (an MCP server, etc.) cannot have its objects listed, so it gets one row with only the core gate and the external gate.
8. What becomes promises is the core gate, whose token, and the destination with its sharing scope. External gate scopes and external-side permissions cannot be checked without calling the external system, so they are included as description and marked "見込み".
9. The scope is external counterparts (rows whose kind in the external systems list is "外部の相手"); infrastructure comes later.
10. From each row of the external systems list, one can move to the external object × operation list filtered to that counterpart's rows, and from an external object × operation row, one can go back to that row of the external systems list.

## Data model list

How it differs from the other lists: the other lists have what the core does as rows. The data model writes what the core records, one DB table per row. A row's contents are written in the data model notation (the way of writing set by rules 5–12); on the page they are split into table columns, and each row's original notation lines can be opened and read row by row.

1. A row is one DB table. It is generated by a script from the DB catalog of the production tree; rows are not added by hand.
   - Row ids are sequential numbers of the form D-001. Table names and numbers are fixed in the ledger; when a table is added, the next number is added, and the numbers of removed tables are not reused. Other lists point to rows by this id. Notation lines keep the table name.
2. Table kinds are decided by the shape of the system's DB (example: tables with columns, tables holding only a key and a JSON value, and "外の物" (outside objects) that have no table in the DB but are pointed to by ids).
3. A table's name stays as the DB table name (English, plural as is). When giving it a Japanese name, use a simple word that does not distinguish singular and plural ("会話" (conversation) rather than "会話たち" (conversations)).
4. A table without a Japanese name is shown as "no name" with the mark `?{表の名}` (表の名 = table name). The script produces the count of tables without a name.
5. Relationships between tables are written with three symbols. `--` means it is deleted together when the parent is deleted (DB CASCADE), `->` means the target cannot be deleted while it is pointed at, and `~>` means it points but the DB does not enforce it.
6. Separate relationships by certainty. One with a foreign key in the DB is "宣言" (declared); one with no foreign key but where the code was confirmed to match ids is "コード" (code) (`<logical code>`). One only inferred from names or types (`<logical guess>`) is not included.
7. Columns that hold ids but are not made relationships are named as "関係にしない列" (columns not made relationships), with a one-line reason (a column mixing two kinds of values, a column with nowhere that writes it, etc.). Do not drop them silently.
8. An id whose target table is not fixed (a column that points to one of several outside objects depending on its value) lists the targets as `{a|b via 列}` (列 = column).
9. Datetimes held as integers (milliseconds) are written `datetime(ms)`, and keys inside JSON are written the same way.
10. A reference from a key inside JSON is written `via 列.鍵` (column.key), and a reference to a set of non-primary-key columns is written `via (..) to (..)`. The `to` set must be the same as one of the target's `@unique` sets, or contain the target's whole primary key.
11. Physical properties such as index names, descending order, index method, CHECK names, types not in the notation, and table settings are written apart from the logical lines, on `@pg` lines at the end. On the page, only their count is shown in the "物理" (physical) column.
12. Things the notation cannot express (unread JSON keys, type aliases, extends, vectors without dimensions, etc.) stay on the table's row as "書けない物" (cannot be written), and the script produces the counts per kind.
13. Parent rows of object × operation × permission get a "記録する表" (tables recorded) column listing, as D-id tags, the tables the operation reads or writes as traced from the entry point. Data model rows get the reverse "使う操作" (operations using it) column. What was traced by file:line from the entry point to the function that touches the table, through at most two levels of helpers, is "確か" (solid line); a match by name only is "見込み" (dotted line). Tables reached only through a common prefix (authorization wiring, etc.) and routes taken only on failure are not made tags; only their counts are shown.
14. Tables that many operations pass through, such as audit, error records, authorization lists, and version checks, are "横断" (cross-cutting) and are not shown as tags in the main table. A table linked to no operation is named with one of the reasons "内部の仕組み" (internal mechanism), "非同期の境の先" (beyond an asynchronous boundary), or "辿り切れなかった" (could not be traced to the end). Do not mix "could not be traced" with "internal mechanism".
15. The list is checked as sufficient when every table in the catalog is exactly one row, every relationship target is a row, and every `@pg` line links to some table.
16. Besides DB tables, business objects kept outside the DB (template files edited from screens, .env written by screens, uploaded files, etc.) are made rows as "DB の外の持ち物" (holdings outside the DB), with their location and the ids of the operations that write them. This is so that the scope of migrations and backups can be answered by row; rule 1's "rows are not added by hand" applies only to DB table rows.
17. A system without a DB (an app that runs on a device, etc.) builds the list only from rule 16's holdings outside the DB. Device secret stores (Keychain items, etc.), files, and temporary files deleted after use are also rows, with location, protection class, whether they are included in backups, and when they are deleted. Small-value settings (UserDefaults, etc.) and OS permissions are rows of the settings list, not this list. Rules 1 and 15's check against the DB catalog does not apply. When there are no holdings, do not create the list, and write in links.json that it is not created, with the reason. Leaving it out silently cannot be told apart from forgetting to create it.

## Procedure list

How it differs from the other lists: the other six lists hold the parts (who can do which operation, which screens and settings exist), but not the order of steps or the preparation outside the core (outside providers). Procedures are the source of truth for answering "to make X possible, whom do I ask for what, and what do I do myself, in what order", and each step names rows of the six lists.

1. A row is one goal, with ids as sequential numbers of the form T-00. Steps are listed under the goal, with step ids of the form T-01-1. When one step splits by provider, use the branches T-01-1a to 1d.
2. When a goal presupposes other goals, name their ids in the "前提" (prerequisites) column. T-00 is the deployment base that every procedure presupposes (settings the operator touches that apply to many operations).
3. A step has the columns step kind, who, relationship, provider, what to do, confirmation, and six-list rows.
4. Step kind is one of five: "外部の準備" (external preparation), "配備の設定" (deployment setting), "組織の設定" (organization setting), "本人の準備" (personal preparation), or "物×処理" (object × operation).
5. Who is chosen from the who of the permission columns of object × operation × permission. A who with no relationship to objects, such as the deployment operator, also has a single column not split by relationship, per table rule 10.
6. Relationship is written only when you want to name the relationship to the object. When it is not written, it is enough that the who is allowed through one of its relationships.
7. Confirmation is one of "本番で通した" (passed in production), "画面の案内文から" (from on-screen guidance), "無し" (none), or "AI の選び次第" (depends on the AI's choice). For steps passed in production, write the date confirmed and the provider on the goal row. "AI の選び次第" is for steps that change depending on which tool the AI picks in that turn.
8. The six-list rows column holds the ids of what the step touches: operations (A-), screens, settings, external systems (X-), external object × operation, and data model (D-). Names of items on a provider's screen are copied exactly as they appear on that screen.
9. When the script builds the page, it checks the procedures against the six lists. If any of the following holds, it stops without building the page.
   - A named id is not in the six lists
   - A named operation is neither "可" nor "条件つき" for the step's "who" (or for that column, if a relationship is written)
   - A step for a who not split by relationship (deployment operator, mechanism, etc.) names a setting that is not one that who changes. For example, naming a setting the operator decided at build time (such as the default connection target) in a user's step makes it stop
   - A goal written as a prerequisite does not exist, a step id appears twice, or the kind, who, relationship, or confirmation is not one of the set words
10. Procedures are not put in the ledger and are not made promises. A procedure going stale is reported by stopping at the check in rule 9.
11. Among the operations a procedure names, those whose promise mark is "なし" or "未確認" go first in making promises.
12. When answering, answer only with the procedures of written goals. For a goal that is not written, answer "この一覧には手順を書いていない" (this list has no procedure for it), and do not infer and assemble an order from parts of the six lists. Even within a written goal, steps declared as not written are not filled in from the six lists.
13. Goal candidates are drawn from objects that have write operations in object × operation × permission, and are added one by one.
14. The procedure data is kept in one file, and the script builds the page's procedure tab. Copies are made from that file.

## Building for systems with masters

How-to confirmed in the EC-CUBE 4.3.1 code.

- A master is a table that the administrator registers before business starts and that changes users' routes (products, delivery methods, payment methods, inns, room types, plans, etc.). Store and reservation systems have them.
- In the data model list, mark the master tables.
- For each master table, list its "型の欄" (type fields). A type field is a field that code branches read (validation, switching what screens show, routing). For example, for EC-CUBE products, the number of variants, not counting stock, the sales limit, and the sale type are type fields. The values themselves (individual products) are not listed.
- Write the chains between types. In EC-CUBE, sale type narrows delivery methods, and delivery method narrows payment methods. If the choices reach zero along the way, the item cannot be bought.
- The grid has two axes: "店の摘み × マスターの型" (store knobs × master types). The rows list only the combinations of types that change the route. Include combinations that reach zero along the chain.
- Example questions are also made per master type.
- Permission levels are based on administrator and general user. Administrators may split into the operator and per-site administrators (per inn in a reservation system). General users may also split into members and guests. "自分の拠点" (my own site) and "自分の予約" (my own reservation) are written in the relationship columns of the object × operation × permission table.
- When external systems make up a large part of the requirements (OTAs in a reservation system, etc.), interview before making the lists. Ask about: the number and names of counterparts, direct or via a site controller, which side is authoritative for each object, how notices arrive, how double bookings are handled, and whether there are specifications, test environments, and contracts. The answers greatly change the row counts and estimates of the two external lists.

## Building for apps that run on a device

How-to confirmed with apps that call a core's API (iPhone apps, etc.) (example: amate-apple, 2026-12-07).

- The core being called is one row of external systems (example: the core's portal as X-01). The app's rows are written by the routes the app calls (`/api/...`), and the core's seven-list ids are not written in public rows. The mapping to the core's rows is kept as a separate table on the non-public side, and when the core's seven lists change, only the mapping is rebuilt.
- When the app's requirement details rely on the behavior of the core's server, that link is kept on the non-public side by the core's route name (the form of a row in the core's route catalog, `METHOD /path`) (form: `{"RD-xx": ["METHOD /path"]}`). Core ids (A-xxx) may be renumbered, so point by the machine-made route names. links.ts does not read this link now, so if a core route disappears, it appears neither as a gap nor as a mismatch. Whether to check against the core's route catalog and turn red the requirement details that rely on removed routes is decided separately.
- Rows of the object × operation × permission table are limited to operations that read or change objects inside the device (Keychain items, files, device settings, OS permissions, OS calls, etc.). Requests sent to the core are rows of external object × operation. Components the OS handles (CallKit calls, etc.) are not external systems if they do not go outside; they are rows of device objects.
- Who columns are split by the app's state (example: "サインイン前の人" (person before sign-in), "サインインした利用者" (signed-in user), "仕組み" (mechanism: processing inside the app that runs on triggers handed over by the OS or the core, such as notifications or 401 responses)). A who with no table operations, such as the person who builds and distributes, or UI tests, is not made a column and is written only as the who of settings.
- When the method cannot be determined from the code, external object × operation has one row per route. Values common to all rows are written once, and the script expands them into the rows. The rows are built by the script from the catalog's routes, so adding a route renumbers them. A requirement detail's from does not name external object × operation rows; it names external system rows or operation rows.
- Switching screens by identity fields that the core returns (permissions, etc.) is "見た目だけ" (appearance only) on the app side, and the core is what protects. Do not make it a setting; write it in the screen's display conditions.
- Where the OS blocks without the app checking the OS permission (camera, etc.), the target is ①入口 (見込み). Settings rule 15's confirmation at the reader that it takes effect on the route side cannot be done.
- When building with patches applied to an upstream copy, locations are written as lines of the committed upstream copy. Upstream lines that a patch changes (removes, replaces) diverge from the code that is built, so do not point at them; for lines that a patch adds, the location is a line of the patch file. The script stops if a location hits a line on the old side of the diff between before and after applying the patches.
- Device-only requirements cannot be picked up from the core's requirements. Make the following six sources into a grep catalog over the tree that is built, and for each row decide whether it becomes a requirement detail, a non-functional requirement, or neither. The catalog's counts and locations are kept on the non-public side.
  1. Declarations to the OS (usage strings, entitlements, privacy manifest, background behavior, URL schemes)
  2. Device secrets (Keychain attributes, when deleted)
  3. Device holdings (file protection class, excluded from backup, when deleted)
  4. Doors called from outside (URL schemes, universal links, opening notifications)
  5. Destinations reached directly from the device (outside services not going through the core, images, push)
  6. Network posture (ATS exceptions, https only, redirects, cookies and cache, sign out on 401)
- Among declarations to the OS, those with behavior (usage strings, background, URL schemes) become requirement details, and declaration-only ones (encryption declaration, privacy manifest) become rows of the non-functional requirements list. What CI gates guard (translation floor, English upper limit, handling of upstream copies, requirement checks) becomes non-functional requirement assurances.

## Building for hook-driven gates

How-to confirmed with a set of gates that a harness (Claude Code, etc.) runs through hooks before and after AI tools and at the end of replies (2026-12-07). Unlike ordinary systems, what can be protected rests on what the harness shows the hooks, what the hooks can do, and when they run, so write from that foundation.

- Put a **list of assumptions** outside the seven lists. A row is one property of the harness, with kind ("見える物" visible things, "打てる手" available actions, "時機" timing, "体の仕組み" agent mechanics, "届かない所" unreachable places, "壊れたとき" when broken), evidence (documentation, observation, test, code comment; if not read in documentation, say so), the gates that rely on it, and what happens if it breaks. A requirement detail's from names gates and assumptions. This is so that, from an assumption broken by a harness upgrade, the affected requirements and gates can be found.
- **Mechanism tables** (event × tool × gate, agent × tools it may hold) are built by script from the wiring file (common rule 1). When the receiver translates an event and runs it under another event's gates (treating a tool failure as after-tool, etc.), read that translation in the receiver code too. Otherwise, gates that do run get written as "0".
- **Instead of the object × operation × permission table, put a judgment table.** A row is one condition of one gate; the operation column is the judgment ("止める" stop, "知らせる" notify, "通す" pass, "記録だけ" record only), and the permission columns are who can open a way through ("人の一言" a word from a person, "AI が書ける語" a word the AI can write, "子の体" a child agent, "別の会話" another conversation, "誰も開けられない" no one can open). **Always keep a way opened by a word the AI can write separate from a way opened by a word from a person.** Merging them into one in explanatory text erases the difference in the strength of protection.
- Whether to pass or stop when it cannot judge (cannot read, no tool, timeout) is a judgment row for each condition. Handling when the whole receiver fails is written in the assumption kind "壊れたとき".
- **No screen list** (write the reason in the file of not-needed rows). For the data model, the state files that gates leave are rows in the form of data model rule 17.
- **Unreachable places** (escape routes the gates do not see: other tools, characters inside the shell, a person's hands, etc.) are written in the assumption kind "届かない所", and are also shown on each gate's page. They are not hidden, because they are part of the range a gate can protect.
- **Suspect what differs from the rest**: compare the mechanism tables and the judgment table, and line up the number of gates per event, the difference between the end of the main conversation and the end of a child agent, the set of tools per gate, bias in who can open, and bias in the number of requirement details. Check each difference in the code one by one to see whether it is intentional or an omission; if intentional, write the reason in a code comment or in the table. Differences without a reason are candidate omissions.
- The checks between tables and against the code (the mechanism tables match the wiring, every gate has judgment rows, named ids and files exist) are made tests, with negative controls (common rule 7).

## Building for CLI tools

How-to confirmed with a tool that runs only as commands, scripts, and scheduled runs (CI workflows), with no screens for people to operate and no DB (example: req-tools, 2026-12-11).

- Entry points split commands run directly by the arguments that change the type of output (writing an output file, emitting JSON, only checking, etc.). They are not split by arguments that only pass input (settings path, tree path, etc.). Scripts that wrap commands, and steps that call the tool inside a workflow job, are also entry points; when one job calls the tool twice, split by step. Put the list of entry points in a route file (example: `routes.md`), and have links.ts and drift.ts read it as routes. Jobs that only run the tool's tests are not entry points; they are how non-functional requirements are confirmed.
- The who columns are two: "運用者" (operator: the person who types commands) and "仕組み" (mechanism: the CI run), and neither is split by relationship to objects (table rule 10). For a tool without authorization code, write once outside the table that anyone who can type the command can call it. The mechanism column allows only operations that have a step in a workflow.
- No screen list. Pages the tool makes are data model rows, as read-only output. links.ts exits with 1 on an empty list, so do not put a screen file in the list; write the reason for not having it in links.json (leaving it out silently cannot be told apart from forgetting to create it).
- The data model, in the form of data model rule 17 (no DB), has as rows the files and temporary files the tool writes. Other trees and ledgers that the tool only reads are not included.
- Settings are settings-file fields, arguments with defaults, environment variables that scripts read, fixed values written in workflows, and the deployment shape (node version, etc.).
- Implementation locations (file:line) are not written by hand but are made by `places.ts` from markers (`{file, find}` in `<欄>_mark`, where 欄 = column). Even when code lines shift, they can be rebuilt from the markers, and when a marker no longer matches, `--check` turns red.

## Things kept outside the lists

- Operations and deployment procedures (migration, canary, how releases proceed, etc.) are not made a new list. Add them as one branch of the requirement tree, and link shell checks to it. However, the running deployment shape (OS, versions, how it runs, number of instances) is a settings row per settings rule 20. The branch holds deployment procedures; the row holds the deployment shape.
- Cross-cutting rules that span all lists are not made a new list; keep them separately as cross-cutting rules.
- Non-functional matters (targets for values and levels, things answered as an enumeration, evidence that something is upheld) are not rows of the seven lists; they go in a separate list outside the rules of the seven lists, the non-functional requirements list. The requirement lists consist of the seven requirement lists and the non-functional requirements list (they are not called "eight requirement lists" (要件 8 覧)). The definitions, and how to sort the items of standards and templates, are in nonfunctional.md.
