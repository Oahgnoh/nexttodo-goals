# Goals

Track goals by the share of NextTodo tasks completed and open ready tasks from Next. Confirm completion to keep a dated snapshot.

## How to use

**Quick start**

1. **Create a goal.** Open Goals in the sidebar or under More on a phone. Select New goal, enter “Prepare to move” and save. Every goal uses Complete tasks, so a name is all you need.
2. **Make progress.** In goal details, create or link two one-time tasks, “Pack boxes” and “Book movers”, and choose Counts toward progress. Complete one to see 1 / 2 (50%).
3. **Confirm completion.** Reaching 100% does not automatically finish the goal. Choose Confirm completion in goal details to save a snapshot. Open More → Goal review in the overview to review your week, month or year.

**Tracking and optional settings**

Enter dates and notes and choose Progress assessment directly when creating or editing a goal. Pick dates or enter YYYY-MM-DD. The due date cannot be earlier than the start date. In goal details, open More to edit, set a focus, copy, save a template, pause, reopen, archive or delete. Use arrow keys to navigate and Escape or Back to dismiss the menu. If data is missing or creation was interrupted, follow the recovery prompt first.

Open a goal to see progress, the next step or why it is waiting, and linked tasks you can filter by status. Expand More info for dates, notes, time calculations and focus card updates.

**Upgrading from an earlier version:** Opening Goals does not rewrite or delete your data. Active and paused goals now use only counted one-time tasks. Other historical records are no longer displayed or included in progress. Completed and archived goals keep their snapshots. Returning to live tracking recalculates progress from current tasks.

**Weekly, monthly and yearly reviews**

Choose More → Goal review in the overview or Goal review at the top of Done in NextTodo. Both open the same window and share the same notes for each period. On wide screens, select Goal review directly in the overview header. Select a week, month or year. Use the arrows or choose a date to jump to another period. Weeks follow the host setting and times use its fixed time zone if available, falling back to Monday and the device zone. Dates are inclusive, up to now.

- The activity chart counts goals with completed tasks, by day for a week or month and by month for a year. Completing multiple tasks in the same goal and date range counts once. Confirmation without activity does not count. Select a bucket by mouse or keyboard to read its range and goal count. Blank means “No verifiable records”; future dates are not drawn.
- Expand Period activity for daily task counts from the same sources as the timeline. Only retained confirmations count as completed goals; archiving alone does not.
- Current stalls follow goal health. An end gap in a past period means at least seven full days without a record since a known observation, not a historical health assessment. Edits, links and access changes affect the available evidence.
- Save a reflection and next step for each period. Notes sync in plugin storage and never create tasks. Clear both fields and save to remove a note. If the first day of the week changes, saved weekly notes stay with their original date ranges.
- Expand Local export · JSON to select all content for the period or a single goal, confirm the scope, then choose Save JSON file. Only goals with dated activity or confirmations are included, with daily counts, versions, time zone, calculation rules and missing data flags. All includes the saved period notes; a single goal does not. No native task titles, task IDs or health inferences are exported. The plugin does not upload the file. This is not an account backup. Check the result on your device; cancelling need not return a different response. Calculation details stay folded under How these figures work.

**Trends & history**

Expand Trends & history in a goal’s details. Select 7, 30 or 90 days including today, or All. Only recorded dates are plotted. Gaps are not zeroes. The daily timeline is the text equivalent of the chart. Select a date to inspect its sources. Both dates and individual records are paginated.

- One-time tasks need a current counted link, done status and a known completion time. Dates use the current time zone.
- Only verifiable records up to now are shown. The current task count never determines historical percentages. Relinking, unlinking and changes to access can change available history. Missing evidence means “No records available.” History remains separate from a frozen snapshot after completion or archiving. No daily snapshots are stored.

**Focus card**

Off by default. Open an active goal, choose More → Set as focus and confirm. Choosing another goal replaces the single card. Choose Remove focus to turn it off. The goal name, progress and next task title sync with your account and can appear in widgets and plugins allowed to read cards. Enable it only if you want that information shown.

On supported NextTodo clients, choose Plugin cards in the menu bar panel or desktop widget, or select the card in a supported phone widget. It shows overall progress and the next ready task, or why there is none. With no eligible tasks, progress is not shown as zero. Newer clients can open the goal directly. Older clients may show a text summary or just open Goals; look for “Focus goal” in the overview. Widget availability depends on your client.

The card uses the language in which you selected it. Updates are combined about once a minute while NextTodo is open and rechecked on return to the app. Limited access, offline changes or suspension can delay updates. Return to the app if native changes were not reported. The card hides while the goal is paused, completed, archived or missing linked data, and returns when eligible again. Deleting the goal removes the card without picking a substitute.

**Folders and calendar**

Select a goal above the folder list to open its details. The local count includes readable tasks directly in this folder, including tasks marked Linked only, not subfolders. Overall progress is the same as in Goals. If two folders have one counted task each and one is done, both show one link and 50% overall. Missing access never turns a partial count into a live score. Archived goals and goals with no visible links here take no space.

On the calendar, 🎯 means a goal is due. One mark counts all goals due on that date, e.g. 🎯2. Counts above 99 show 99+. Pausing keeps deadlines. Rescheduling, completion, archiving or deletion updates the old dates in the background. Only dates in Goals are used. Task dates, filters and marks from other plugins stay untouched.

Goals checks for changes about once a minute while NextTodo is open and on return to the app. Marks cover the first 2,000 distinct dates in chronological order. NextTodo shows only one mark per day and may prioritize a tag or an earlier plugin. Check goal details for full deadlines.

**Copying goals and personal templates**

In goal details, open More and choose Copy goal or Save as template. When you have personal templates, choose New goal → Create from template to select, preview or delete one. Cancel the preview or go back to return to your draft. To start from scratch, just enter a name and save. Templates survive deletion of the source goal. Deleting a template never changes existing copies.

Rename the new goal if needed. Choose Shift dates together and select or type a date (YYYY-MM-DD). The due date moves by the same number of calendar days as the start. Without a start, the reference is the due date. Missing dates stay blank. You can also clear all dates. Review the preview and choose Create goal.

Copies and older templates carry over only the name, description, appearance, dates and progress assessment. Each new goal starts active. Tasks, links, history, reviews and snapshots are excluded. Canceling before creation writes nothing. If saving fails, retry in the same window.

**Creating tasks**

Choose New task in goal details. Enter a title and select a writable, unarchived folder. The due date is optional. Create task adds one task in that folder and links it here. Select its title to manage reminders, repeats and dependencies in NextTodo.

If interrupted, return to Goals or goal details and choose Finish linking or Finish cleanup instead of creating another task. Recovery checks the original ID, never the title, and never creates or deletes a task. If missing, check sync and folder access. If you undid creation or no longer want the link, Dismiss recovery removes only the recovery record.

**Will completing a task change progress?**

Link a task in goal details, or choose Link to goal from the More menu of a task. Choose Linked only or Counts toward progress when linking or creating a one-time task. The latter counts completed tasks immediately. Cancel before saving to discard the changes.

Task completion uses the share of completed one-time tasks marked Counts toward progress. Waiting and paused tasks remain in the total. Dropped, deleted and repeating tasks, as well as tasks marked Linked only, are excluded. Repeating tasks can be next steps but do not count toward progress. With no eligible tasks, there is no percentage. Pausing a goal does not stop its tasks from updating progress.

Each task has one destination. Under Linked tasks → Manage link, change how a task counts, confirm a move or unlink it. Linking leaves titles, folders, repetition and dependencies intact.

**Progress and remaining work**

Goals default to Deadlines only. When creating or editing a goal, choose Compare with elapsed time and set different start and due dates. The elapsed share is full calendar days divided by the total including both dates: 0% on the first day, 100% the day after the deadline. A difference of exactly 10 percentage points either way is on track. At 40% progress and 60% time elapsed, you are 20 percentage points behind.

An unmet goal is due soon with 1–3 days left including today. A stall takes 7 full calendar days without progress, excluding today and the day of the last gain. Only counted task completions qualify, never renames. No reliable date means no stall warning. No pace verdict appears before the start, after the deadline, while paused, once the target is met or with incomplete data.

Details show how many tasks remain. A daily suggestion divides remaining tasks by days left including today, rounding up. Seven tasks over four days gives two per day. This is not a prediction of which tasks will be available. No deadline means no daily split. Goals sends no system notifications.

**Next steps**

The overview starts with your selected focus goal when visible. Select the card for goal details or a task to open it in NextTodo.

Next sits beside the focus goal on wide screens. On phones it shows one or two suggestions by default. Expand to see the rest. It uses the first three suggestions from the panel above Next in NextTodo, one per goal, including tasks marked Linked only. A task on the focus card is not repeated or replaced by a fourth suggestion. Empty sections disappear. Your NextTodo filters stay unchanged.

On wide screens, four radio options with counts switch between Active, Paused, Completed and Archived; narrow screens use a compact selector. The hidden control never enters the tab order. Use Tab to enter and arrow keys to switch, with Home/End for first/last; choice and focus survive width changes. The active count includes the focus goal, which appears only once. Paused, completed and archived views omit active suggestions.

Regular cards show completed and total task counts beside the percentage. The bar tracks overall progress. Completed and archived goals retain their snapshots. The card highlights one key status; open it for the full details.

NextTodo determines readiness. Overdue tasks come first, followed by tasks due later today, future dates and undated tasks. Each group uses the task’s own deadline (end of day if no time), then task ID. Goals does not infer deadlines from dependent tasks. Tasks assigned only to others, read-only, paused or archived are excluded.

When nothing is ready, check the goal for prerequisites, a future start time or completion to confirm. Only visible prerequisites are named. Completing or undoing a prerequisite updates suggestions as NextTodo changes task status.

**Goal information on tasks**

Open a linked task to see the full goal name and progress. Choose View goal to go straight to that goal. When access narrows, the panel hides goal information for inaccessible tasks and keeps their links.

Task badges show up to 8 characters. After a rename, relink, unlink, archive or deletion, Goals updates only its own changed badges, never the original task or other plugins’ badges. The background checks about once a minute while NextTodo is open and on return to the app. Badges may lag behind; the panel and progress do not depend on them. This version requires NextTodo plugin API 1.6 or later in the 1.x series.

**Completing, archiving and deleting goals**

Reaching 100% does not automatically finish a goal. On an active, verifiable goal, the focus card, regular cards and details show Confirm completion as the main action. A click re-reads the goal and scoring evidence, then asks for confirmation. Cancelling, or changes to data or access while prompting, write nothing. Completion refreshes focus, counts and recommendations and offers View completed. Reopening clears the summary and recalculates live; confirming again freezes a new snapshot. Archiving preserves progress and the previous status. Deleting a goal permanently removes its links and older details, not the native tasks. If cleanup is interrupted, you can resume it later.

Only an explicitly confirmed completed goal with a retained snapshot shows a memorial card. It highlights the goal name, confirmation date and final progress. A valid start date adds inclusive calendar days from start to confirmation in the account time zone. The first confirmation may have a short transition, which is off on later views or with reduced motion. Archiving a completed goal keeps the real result and Restore action. Archive-only goals, unconfirmed 100% and old summaries do not create a new card.

NextTodo stores your goals in plugin storage (1 MB total). If saving fails, keep the editor open and retry. If the goal has changed elsewhere, copy your changes before reopening it to review the latest version. Avoid editing the same goal on multiple devices at once.

## Permissions

Read tasks, folders and sharing: verify selections and folder access, calculate progress, suggest ready actions and explain waits. Review periods follow the time zone and week start preferences in your account. Links and temporary recovery records store identifiers, role, time and step, never task text.

Modify tasks and folders: only to add one task to the selected folder when you submit. Existing tasks and folders are not edited. You can limit access to specific folders. Goals never recreates or deletes tasks on undo, unlinking or deleting a goal.

If a task is missing without proof of deletion, its link is kept and the affected total is hidden. Restore folder access to recalculate, or unlink an obsolete reference manually.
