# ResolveProof — closure evidence for Jira incidents

ResolveProof is a Forge app that makes an incident owner check repeat failures and Confluence guidance before closing a Jira or Jira Service Management defect. Its issue panel assembles source-linked evidence. The owner records how the fix was verified and signs a receipt. A Forge workflow validator can require that current receipt on the Resolve/Close transition.

The intended user is an engineering or service desk owner closing a recurring incident. Jira and JSM already show issue links and suggest articles. ResolveProof adds one accountable closure step: inspect the earlier failure, update stale guidance, record verification, and make that sign-off visible to the workflow gate.

**ResolveProof Evidence** brings the signed record into Jira Rovo Chat. A responder can ask who signed, what they verified, which records they reviewed or excluded, and whether the receipt still passes the source revision checks.

## End-to-end behavior

1. Open **ResolveProof** on a Bug or Incident. The Forge resolver reads the current work item as the user. It retrieves explicit Duplicate links, searches historical same-project Jira issues, and searches Confluence pages. Every candidate has a source link; an explicit link is identified separately from a title match.
2. The panel requires separate `Root cause:`, `Fix:` or `Mitigation:`, and `Verification:` fields with substantive content in the current description; mentions such as “not yet supplied” do not count. It flags a prior resolved candidate as a possible recurrence. Confluence search results are candidates: the owner reviews applicable pages, revises an applicable page marked `Status: outdated` or older than 180 days, and can exclude an unrelated page only with a specific reason recorded in the receipt. If a two-term Confluence query exceeds 30 results, the app retries with three, four, then five required symptom terms; the panel and receipt state the actual query scope and warn that fewer-term pages were not inspected. If the strictest query still overflows, signing remains blocked. Zero matches are shown as uncertainty, not proof that no history exists.
3. The assigned owner updates the work item and any applicable stale knowledge page, opens the cited records, classifies the pages, and writes a specific verification note. `signOff` repeats the analysis on the backend, rejects issue or page revisions the owner has not seen, checks Jira assignee identity, and saves a timestamped receipt plus a separate audit record in Forge KVS.
4. When an administrator adds **ResolveProof closure sign-off** to a company-managed project's Resolve/Close transition, its Forge validator checks the latest receipt. It blocks a defect transition if no receipt exists, the issue or a reviewed Confluence page changed after signing, the transition edits the evidence fields, or the receipt is older than 24 hours. Non-defect work items pass through.

The app runs on Forge. Its UI uses `@forge/bridge`, its backend calls Jira and Confluence APIs, and its receipt uses Forge hosted storage. No work-item content is sent to an external AI service.

The latest receipt and each audit copy store the signing owner's Atlassian account ID, display name, signing time, verification note, reviewed Jira issue keys, and reviewed or excluded Confluence page versions and reasons. An hourly Forge scheduled trigger checks a successful-cycle timestamp. Once seven days have elapsed, it scans both receipt key ranges with KVS cursors and reports each account to Atlassian's Personal Data Reporting API with its oldest stored signing time. The hourly check avoids missing a full week if a weekly trigger fires slightly early; it does not report the same account each hour. If Atlassian returns `closed` or `updated`, ResolveProof deletes that owner's latest receipts and all historical receipt copies; any reopened issue then needs a fresh sign-off. Other owners' receipts remain. A failed report keeps the receipts and does not advance the cycle timestamp.

## ResolveProof Evidence in Rovo

In a synthetic incident test, built-in Rovo found the Jira issue and Confluence runbook but reported that it could not access the Forge KVS receipt or confirm what the owner signed. The **ResolveProof Evidence** agent calls a read-only Forge action, **Explain closure evidence**, with a Jira issue key or browse URL. The action reads the stored receipt, checks Jira and Confluence as the requesting user, and returns links to accessible evidence. If a linked record is unavailable to the user, the action also withholds the verification note and exclusion reasons, which may refer to that record.

The agent explains whether an open issue has a current, blocked, or missing receipt. It also reports the search scope recorded at sign-off, including the minimum number of symptom terms each Confluence result had to match. For a Done issue, it can retrieve the historical sign-off, including the recorded verification and exclusion decisions when visible. Reclosing the issue requires a new sign-off. A current receipt passes the issue and source revision checks at lookup time. The owner signs in the ResolveProof panel, and Jira's workflow validator makes the decision when a transition is requested.

## Development and installation

Use Node.js 24.22.1 or newer and ensure `node` and `npm` are on your PATH. Development used Node.js 24.23.0 with Forge CLI 16.

```powershell
npm install
npm --prefix static/app install
npm run build
npm test
npm run benchmark
```

The app is registered in the `ResolveProof` Developer Space and deployed to the Forge `development` environment. The account owner can use a [Forge-scoped Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens) with `forge login`. Run `forge lint` and `forge deploy -e development` after changes. The [official demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) has seeded Jira, Confluence, and JSM data and lasts 90 days; provision it with `forge site provision`, then install with `forge install -e development --demo-site -p Jira` and connect Confluence on the same site. Forge's [app compatibility model](https://developer.atlassian.com/platform/forge/app-compatibility/) permits only one technically required product; ResolveProof installs in Jira, then Confluence must be connected before enabling sign-off or its validator in a project.

To enable the gate, a Jira administrator opens a **company-managed** project's workflow editor, selects its Resolve/Close transition, adds the **ResolveProof closure sign-off** validator, and publishes the workflow. The panel can be used without the validator; the validator is what enforces sign-off. The [Forge validator reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/) documents its configuration.

Install the **production v2.1.0** build: [Install ResolveProof](https://developer.atlassian.com/console/install/e1c3753d-6cb5-47bf-86ac-53b4538cd01b?signature=AYABeBOAFSec4xhDfM%2BeudFSf6kAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBjKCayrb74QAaxNMfJVaN7AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDAEDHu2rcRKOkKWstwIBEIA7dP4dkMIfY10NoEEf0o117No6BCGb59DgsT6EO7rJEpMbzYatDLVw67%2BgUwDXe1WAIHztlMuJZ6voxhIAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGLnhR7uV%2FyLNXRxs9ywqcRAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMGL9qoUCkUPi4YSqPAgEQgDsZxlfxM2A2u0utNd1wBAG3Q6seaI8%2FEvLdV3NkPX%2FImrAFyePWcKZmOm33Tk7qPG6ErnIIZ8Y1HenZUgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAaanZlK0grBuKqm0wXRPvJUAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyRfaL7WwX55g0TpxoCARCAOycfaTVSqHbBIYtAxdL15QoE%2F9xxBjALOSnfaQ6YWALvvqe3FZg35sJYSK9XRIL59KE9ikAhNALeIsGGAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHs8RvL9E0roLYnTnTvfzlj%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI10pohuKX%2F4HdOomZsTJ36H4dKEiRlCLbJF6TIE9LRjkLUIye1z%2BRjYdSCvVY0suVi10CKJDCrM%2FuZG1%2FTAh7nsk0%3D&product=jira&product=confluence). A site administrator must install it on a site with both Jira and Confluence. In a company-managed Bug or Incident project, add **ResolveProof closure sign-off** to the Done or Resolve transition and publish the workflow. Open the assigned test issue and the **ResolveProof** panel, review the source records, and sign the verification note. The official development site has both products installed; production and development keep separate receipts.

## Judge walkthrough on a fresh site

Use a site with Jira and Confluence and a Jira administrator account. Open **Install ResolveProof** above, install the production app into Jira, and connect Confluence on the same site. Both products must be connected before testing the workflow gate.

1. In a **company-managed** software project, create a Bug titled **Checkout payment timeout after queue retry**. Mark this historical fixture Done before adding the validator. Ensure its workflow sets a Resolution and resolved date. Create the next Bug only after this historical Bug is resolved, so the app can identify the order of events.
2. Create a Confluence page titled **Checkout payment timeout runbook**. Paste the following synthetic content and publish it:

   ```text
   Synthetic ResolveProof QA fixture. Status: current.
   Checkout payment timeout after queue retry.
   Root cause: queued retries reused an expired payment token after a timeout.
   Fix: refresh the token before retrying and preserve an idempotency key.
   Verification: DEMO-RETRY-02 describes expired-token retries and duplicate-payment prevention in this synthetic fixture.
   ```

3. In the Jira workflow editor, select the transition to Done, add **ResolveProof closure sign-off** under validators, and save or publish the workflow. Apply it to the Bug work type. The issue panel alone does not enforce closure.
4. Create a second Bug with the same title and assign it to your own account. Initially leave its description as **Synthetic QA recurrence; closure evidence has not yet been supplied.** Open **Apps → ResolveProof** on the issue. Try Done: Jira should reject the transition and display **Open ResolveProof and sign off the closure evidence before this transition.**
5. Edit the current Bug description to the following, then refresh the ResolveProof panel:

   ```text
   Synthetic ResolveProof QA fixture: recurrence after the earlier Bug was resolved.
   Root cause: queued retries reused an expired payment token after the first request timed out.
   Fix: refresh the payment token before each queued retry and preserve an idempotency key.
   Verification: DEMO-RETRY-02 checks expired-token retries and duplicate-payment prevention in this synthetic fixture.
   ```

6. Open and review the earlier Jira Bug and the published runbook through their source links. Mark the Jira record reviewed and the runbook **Applicable · reviewed**. If the search also finds an unrelated page, inspect it, select **Not relevant to this issue**, and write a specific exclusion reason. An applicable outdated page must be revised and published before refreshing the panel.
7. Enter a verification note of at least 30 characters, for example: **Synthetic QA: reviewed the earlier Bug and the current checkout runbook and checked the DEMO-RETRY-02 fixture statement.** Sign the closure evidence. The panel should display **Valid for closure**. Select Done, reload Jira, and confirm Done plus the historical receipt.

For the revision check, repeat sign-off on a reopened Bug, then edit and publish the applicable runbook before selecting Done. The validator should reject that stale receipt. Refresh the panel, review the changed page, and sign again to continue.

### Test the Rovo agent

Use the production installation link above on a site where Rovo is enabled. In Jira, open **Chat → Agents**, choose **ResolveProof Evidence**, and grant access to the Forge action if prompted. [Atlassian's Rovo Chat instructions](https://support.atlassian.com/rovo/docs/chat-to-a-rovo-agent/)

1. After step 4 of the walkthrough, ask: “Explain the ResolveProof closure evidence for ISSUE-KEY. Who signed, what did they verify, and can this receipt be used to close the issue?” Replace `ISSUE-KEY` with your test Bug's key. The agent should report that no receipt is stored.
2. Complete the review and sign in step 7. Ask again before selecting Done. The agent should report a current receipt and link to the reviewed records.
3. While the Bug is open, edit its summary and ask again in a fresh chat. The response should explain that the issue changed after sign-off and needs a new receipt.
4. Review and sign again, then select Done. Ask about the same issue in a fresh chat. The response should identify the historical sign-off and explain that a new closure requires a fresh review and receipt.

## Demonstration

The public English demonstration runs approximately 2 minutes 24 seconds and covers the core production v2.0.0 issue panel and workflow validator. It combines captured UI states with an actual Done-transition recording on an Atlassian site. All incident and knowledge content is labeled **Synthetic QA**. The Rovo walkthrough above covers the agent added later. [Watch the public demonstration](https://youtu.be/vGgWfY7wESM)

1. Show the production installation page, then RPQ-2 with missing root cause, fix, and verification sections.
2. Select Done and capture the production validator's rejection while Jira remains To Do. Then show the earlier resolved RPQ-1 as a possible recurrence for RPQ-3.
3. Show the current checkout runbook in Confluence, the reviewed records, and the unrelated library checkout policy with its written exclusion reason.
4. Sign the completed RPQ-3 evidence. The receipt records the owner, verification note, one reviewed Jira issue, one applicable Confluence page, and one excluded page.
5. Close RPQ-3, reload Jira, and show persistent Done with the historical receipt.

The capture sources and frame timestamps are retained locally. `release/storyboard.json` contains the narration, and `release/make_demo.py` generates the video and English subtitles. The earlier page-version rejection tests are documented separately in the validation record.

## Evaluation

`npm test` covers Jira ADF extraction, candidate ordering, stale-page and closure-evidence checks, explicit duplicate links, receipt invalidation, paginated privacy reporting with account-isolated deletion, and the Rovo action's receipt states and permission checks. `npm run benchmark` reads public metadata from [Atlassian's JRASERVER project](https://jira.atlassian.com/projects/JRASERVER/issues). Its title ranker sees only issues created before each query and never sees Duplicate link labels. On December 1, 2026, the fixed sample of 1,000 Bug issues yielded 12 later query issues with a linked older issue in the sample. After normalizing encoded symbols and short technical tokens, title overlap found a linked duplicate above its 0.34 threshold and in the top five for **6/12 (50%)**. [JRASERVER-79477](https://jira.atlassian.com/browse/JRASERVER-79477) versus [JRASERVER-79343](https://jira.atlassian.com/browse/JRASERVER-79343) remains a missed paraphrase.

That result is a failure analysis of title ranking, not an end-to-end Forge score. The app displays already-existing Duplicate links as reviewable evidence; this is not new-duplicate detection. The benchmark does not simulate the app's Jira and Confluence retrieval limits, Confluence relevance, validator reliability, or closure outcomes. These need measurement after live deployment, with the evidence available at each work item's creation time kept separate from later labels.

The controlled live validation measures real platform behavior on synthetic fixtures: RPQ-2 without a receipt was denied; RPQ-3 with a changed reviewed runbook was denied; RPQ-3 with a current receipt was allowed and persisted Done. A later unrelated library page was excluded with a written reason while the applicable runbook remained reviewed. These are functional cases, not estimates of saved hours or production defect reduction.

Four tests in Jira Rovo Chat on development v3.3.0 covered an unsigned issue, a newly signed issue, a receipt invalidated by a Jira summary edit, and a Done issue with a historical receipt. The historical response retrieved the signer, signing time, verification note, reviewed page revision, and recorded exclusion reason from Forge storage. It explained that the old receipt could not authorize another closure.

A separate Jira Rovo Chat check on production v2.1.0 retrieved the existing production receipt for the closed synthetic payment incident. The answer included its signing time, workflow evidence, why the library checkout policy was excluded, and the two-term minimum used to search Confluence. It identified the receipt as historical and directed the owner to sign again before a new closure.

![Production Rovo Chat retrieves the recorded sign-off and source decisions for a synthetic incident.](release/rovo-receipt.jpg)

## Codegeist status

Registered for Codegeist 2026 on December 1, 2026 as a new Forge project. **Production v2.1.0** includes ResolveProof Evidence and is deployed to the official development site with Jira and Confluence. **Development v3.3.0** is a separate installation with separate Forge KVS data.

All **34 automated tests** pass, the Custom UI builds, and Forge lint reports no issues. The tests cover closure evidence, source revision checks, privacy reporting, and the Rovo action's receipt and access handling. Gemini 4 NEON Extra High reviewed the workflow and privacy handling. Independent Astra and Gemini reviews cleared the Rovo development build.

Controlled tests on the real Atlassian site exercised missing-receipt rejection, an applicable outdated runbook, exclusion of an unrelated old page, a page edit after panel load, invalidation after sign-off, and successful persistent closure. On December 2, the RPQ workflow was switched to the production validator. Production logs confirmed rejection of RPQ-2 without a receipt and acceptance of RPQ-3 with two classified Confluence candidates. An independent Jira reload confirmed persistent Done and the historical production receipt. The judge installation link, public source, and English video are available. The [Devpost entry](https://devpost.com/software/resolveproof) was submitted on December 2, 2026 (Beijing time) in Apps for Software Teams and Best Agents – Rovo/Assignable agents. Devpost confirmed “Project submitted!”. An independent Astra review passed the engineering checks; the next impact evaluation is a pilot with incident owners.

The [official Codegeist rules](https://codegeist2026.devpost.com/rules) require a working Forge installation link, a public demonstration shorter than five minutes, and English submission materials. The deadline is December 22, 2026 at 12:00 PM PST (December 23 at 04:00 Beijing time).

## Privacy policy

Effective date: December 2, 2026. ResolveProof is maintained by Zhang Yizhou (张逸舟), an independent entrant in Codegeist 2026. Contact: [zyz1218583629@gmail.com](mailto:zyz1218583629@gmail.com).

ResolveProof reads the selected Jira issue, related same-project issues, matching Confluence pages, and the current user's account identity to prepare a closure review. When an owner signs, the app stores the owner's Atlassian account ID and display name, signing time, verification note, issue and page identifiers and revision times, page exclusion reasons, and the search scope. The latest receipt and historical receipt copies are stored in Atlassian Forge KVS for that app installation. Jira descriptions and Confluence page bodies are read for analysis; the app does not copy their full text into receipt storage. The app does not send work-item content to external AI providers or use it to train models.

Signed records support the issue panel, closure validation, and the review history. The 24-hour signing window determines whether a receipt can authorize closure; it is not a data-deletion deadline. A scheduled task checks hourly and reports account IDs and the oldest stored signing time to Atlassian's Privacy API once seven days have elapsed since the previous successful cycle. When Atlassian returns an account as closed or requiring an update, the task removes that account's latest and historical receipt copies. A later closure requires a new sign-off. Technical diagnostics are held in Forge logs under Atlassian's platform controls. Uninstall retention follows [Forge's hosted-storage lifecycle](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/).

When a user asks ResolveProof Evidence about an issue in Atlassian Rovo, the Forge action checks the user's Jira access before opening the receipt. It checks access to each linked Jira issue and Confluence page before returning its source details. It withholds the verification note and exclusion reasons whenever a linked record is unavailable. Rovo processes the returned evidence inside Atlassian services.

For access, correction, or deletion requests, email the contact above with the Atlassian site and affected issue key. Do not include a password or API token. Installation administrators control app access on their site. This policy describes the app's data handling; Atlassian's own services operate under Atlassian's privacy terms.

## Terms of use

ResolveProof is offered without an app subscription charge for evaluation and Codegeist judging. Installation requires an authorized Atlassian site administrator and a site with Jira and Confluence. Administrators choose the workflows that use the closure validator and should test it with synthetic issues before applying it to team work.

Users must have permission to access the records they review. Signing records the owner's review of the displayed query results and verification note. The app checks those records and their saved revisions; it does not independently establish that an incident's underlying cause has been fixed. Search coverage and any query tightening are displayed in the panel and stored in the receipt.

The service is an evaluation release without an uptime commitment. Administrators can remove the workflow validator and uninstall the app. Data handling and support requests follow the privacy policy above. Third-party packages retain their respective licenses.

## Contributions

Zhang Yizhou is the entrant and project owner. He set the competition objective and quality requirements, requested Gemini's direct design involvement, and directed iterative improvement before submission. Codex assisted with implementation, evaluation, and platform testing. Gemini 4 NEON Extra High directly edited the interface and independently reviewed the functionality. The demonstration incidents are synthetic; the Jira, Confluence, storage, and workflow actions were tested on a real Atlassian development site.
