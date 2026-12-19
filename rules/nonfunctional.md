# Definitions and rules of the non-functional requirements list

The requirements list consists of the seven requirement lists and the non-functional requirements list, and the rows of the seven lists are broken down into requirement details. We do not call it "eight requirement lists".

This document gives the definitions and rules of the non-functional requirements list, and where to sort the items of standards and templates into it (the criteria for picking). The non-functional requirements list is a separate list outside the rule of the seven lists (every list links to the central table). It answers non-functional questions that the rows of the seven lists cannot fully answer, it need not link to operations in the table, and its rows are of three kinds: level, list and assurance. The rules of the seven lists are in rules.md, and this document is referred to from its section "Things kept outside the lists".

As the example, we use the sorting of the 238 items of IPA's Non-Functional Requirements Grade 2018 for rust-idp (the sorting table is public, in `systems/rust-idp/nonfunctional/`; the example shows only the item numbers linked to rust-idp's non-functional requirements list). We do not copy the text of the standard; we write only item numbers and names in our own words.

## Kinds of rows

1. A level (水準) is a target answered with a value or a degree: uptime, how much data may be lost, response time, number of users, how long records are kept, and so on. Decide one value and write it; do not write a range.
2. A list (一覧) is something answered with an enumeration: specifications followed, languages, events watched, environments, documents, and so on. Only for enumerations whose entries do not each have a value.
3. An assurance (保証) is evidence that something is kept. Write which tests, verifications, drills or checks confirm it. An assurance row points by its links to the level, list or seven-list rows it backs.

## Rules of the non-functional requirements list

1. A row's id is `NF-<数>`, and it has exactly one kind (level, list or assurance). The script assigns the number; do not write it by hand in documents or pages.
2. A row has English and Japanese text, the item numbers of the standard or template it is based on, how it is verified, and links. A row may have several item numbers.
3. Links are ids of seven-list rows, ids of requirement details, and other `NF-` ids. The script checks that link targets exist.
4. How it is verified is a list of pairs of a text on how to verify it (how) and where that is (ref); write it as a list even when there is only one pair. The script treats a verification that is not a list as an error. In a public repo, ref goes only as far as a CI `workflow#job` or a document path, and names neither the test file nor the function. For things verified by tests, point to the existing job that runs those tests.
5. A verification without ref is allowed only for rows whose values are not made public (rule 6).
6. Do not write monitoring alert thresholds, windows or notification recipients in public rows. In a public row, write only "the thresholds and recipients are not published", and keep the values only in the monitoring service's alert settings, in no repo.
7. Content fully answered by seven-list rows and requirement details is not made an `NF-` row. Point to the seven-list row from the sorting table (picking criterion 1). Do not write the same content in two places.
8. Do not copy the text of standards or templates. In the sorting table and on the page alike, write only item numbers and names, contents and reasons in our own words.
9. The script checks duplicate ids, missing English or Japanese, that link targets exist, the form of item numbers, the form of ref (that the job of `workflow#job` exists and that the document file exists), and the value of the kind. As negative controls, confirm that copies breaking each of these one at a time turn red before using it.
10. The words of the non-functional requirements list appear on the public page, so, as with the seven lists, do not write words from private places (ledger, promise and so on).

## Rules of the sorting table

1. List every item of the standard or template, one per row, and put every item in exactly one sort. The sorts are five: 7 覧 (seven lists), 水準 (level), 一覧 (list), 保証 (assurance) and 対象外 (out of scope).
2. A row has the item number, the sort, a name in our own words, contents, a reason and links. Rows sorted as level, list or assurance leave the contents empty; values, states and plans are written only in the `NF-` row (writing the same content in two places lets one get fixed and the other drift). The script builds the contents of the table to read from the links, as 「NF-n を見る」 ("see NF-n"). The reason of a level, list or assurance row states the type of answer in one phrase.
3. A seven-lists row has at least one id of a seven-list row or a requirement detail in its links.
4. A level, list or assurance row has an `NF-` id first in its links, and that row's kind matches the sort. The script checks this.
5. An out-of-scope row starts its reason with one of the four reasons of picking criterion 5.
6. An out-of-scope row that needs a person's decision gets 「（案）」 or 「（案。…）」 (proposal) at the end of its reason. Once decided, remove the mark, and if the sort changes, change it then.
7. Items that overlap in the standard (duplicate pairs) get the same sort as their partner, with 「重複（項番）」 (duplicate (item number)) written in the reason. The script checks each pair.
8. The script produces the counts (per sort, and the number of proposals).
9. That a table item links an `NF-` row, and that the item is among that row's item numbers (rule 2 of the non-functional requirements list), must agree in both directions. Secondary links (links pointing to the other side, in picking criterion 7) also go into the item numbers. The script (`nf-sort.ts`) checks this.
10. An `NF-` id named in a reason is also put in the links (by rule 9, it then also goes into that row's item numbers). Do not write the date of the decision in a reason (the history stays in the commits). The script checks this.

## Picking criteria

Apply the following, in order, to each item of a standard or template, and put it where it first matches. When in doubt, prefer the earlier step (do not make a level of what can go in the seven lists).

1. Is it fully answered by seven-list rows and requirement details? If so, put it in the seven lists and link the row ids. Things that have no value target and are answered by whether something exists, or by which objects and operations, come here.
    - Example: an item asking whether the system connects to outside systems is answered by the list of external systems itself. An item asking for the number of business functions is answered by the operation rows of the object × operation × permission table, and the script produces the number.
    - Example: an item asking whether data corruption is prevented is seven lists if it is fully answered by the row of the external system used for storage and the requirement details on it (create only once; write only if unchanged since read).
2. Is it answered with a target value or degree? If so, put it in level. Things answered with a time, ratio, amount, number of people or period, and choices of method (take it without stopping or not, how far to keep going), go here.
    - Example: A.1.1.1 (normal hours of operation) is answered with "24 hours a day". A.1.5.1 (uptime) with "99.9% per month". A.1.3.1 (data that may be lost) with "up to 1 hour's worth".
    - Example: A.1.2.3 (how far to keep going during a failure) is a choice of degree: "keep going on the failure of one instance; refuse on a failure of the storage or the signing key".
3. Is it answered with an enumeration? If so, put it in list. Enumerations whose entries have no values.
    - Example: C.1.3.1 (what is watched) is an enumeration of the events watched. C.1.3.4 and C.1.3.5 (watching by stage) are answered by the same enumeration, so they link the same row.
    - Example: C.4.1.1 (development environments) is the enumeration local, staging and production.
4. Is it answered with evidence that something is kept? If so, put it in assurance. Test coverage, how often things are measured, drills, checks (vulnerabilities, licenses), formal verification.
    - Example: A.4.1.1 (restoring) is that the procedure is in a document and drilled on staging. A.4.2.1 (scope of availability checks) is that storage failures and instance replacement are confirmed by tests.
    - Example: B.4.2.1 (how often performance is measured) is that the load workflow is run by hand. The target value itself goes in a level row, linked from the assurance row.
5. If none of these match, put it in out of scope. Choose the reason from the following four, and start the reason text with that phrase.
    - 物が無い (no such object): the product does not have that object. Example: for a server-only product, an item asking about spare user devices.
    - 基盤に任せる (left to the platform): the object exists, but the platform it runs on (the cloud) has it. Example: an item asking about redundancy of network equipment.
    - 製品の外 (outside the product): set by contracts, organization or the rules of the deploying organization, not by the product. Split it with brackets as （契約） (contract), （体制） (organization) and （配備する組織の決まり） (rules of the deploying organization). Example: items asking about maintenance contracts, the hours for responding to incidents, or support for internal controls.
    - いまは作らない (not built for now): could be built, but it was decided not to build it for now. Write the conditions for reconsidering. Do not write when it was decided (it stays in the commits). Example: an item for a safeguard that could be built but was decided against states under which conditions it will be proposed again. Migrations with no plan also go here, and may be written as 「いまは移す予定が無い」 (no plan to migrate for now).
6. An item in a duplicate pair is not run through 1 to 5 again; it gets the same sort as its partner. Example: B.1.1.1 (number of users) and F.2.1.1 are both level and link the same row.
7. When one item spans two sorts, choose one by the center of the question, and point to the other with a link. Example: how often it is measured (assurance) adds the row of the target being measured (level) to its links.

## Notes on judging

- Do not put something in level when it has no target value. If it is settled by whether it exists, it is seven lists or out of scope.
- Do not mix up 「いまは作らない」 (not built for now) and 「物が無い」 (no such object). If building it would create the object, it is 「いまは作らない」, with the conditions for reconsidering.
- Even for things left to the platform, if the product side chooses a value (minimum and maximum instances, backup period), put it in level. Example: A.2.6.1 (how backups are taken) is a platform feature, but the product's deployment chooses the method and period, so it is level.
- Items that need a decision but have not been decided go in a provisional sort with 「（案）」, and their item numbers are listed in the text asking for the decision.
