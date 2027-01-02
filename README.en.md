# Goals

Link NextTodo tasks to a goal. Progress updates automatically as you complete one-time tasks. Review daily progress in Trends & history and confirm completion to save a dated snapshot.

## How to use

**Quick start**

1. **Create a goal.** Open Goals in the desktop sidebar or under More on a phone. Select New goal, enter “Prepare to move” and save. The start and due dates are filled in for you, so a name is all you need.
2. **Make progress.** On the Linked tasks card in goal details, choose New or Link and add two one-time tasks, “Pack boxes” and “Book movers”. Select the checkbox beside one task to complete it and see 1 / 2 (50%).
3. **Confirm completion.** Reaching 100% does not automatically finish the goal. Choose Confirm completion in goal details to save a snapshot.

**Tracking and optional settings**

When creating or editing a goal, start and due dates are required and notes are optional. Like Countdown, dates are chosen only with the wheel dialog: the whole date row opens it, there is no text field to type into, and the keyboard never pops up after confirming. A chosen date shows the full readable form with year and weekday (for example “Fri, Jan 1, 2027”). The due date cannot be earlier than the start date. While the date dialog is open, Back closes only that dialog and keeps the goal dialog open. Open More at the top-right of the goal details header card to edit, pause, reopen, archive or delete. New goals default to starting today and ending three months later, and both dates can be changed. Use arrow keys to navigate and Escape or Back to dismiss the menu. If data is missing or creation was interrupted, follow the recovery prompt first.

The floating More menu and the create/edit goal, create task and link task dialogs follow the Countdown community plugin’s style: the menu sits beside its trigger button, and dialogs use a top icon and name, grouped field cards and a bottom action bar. Each field group is one rounded card: only the card has rounded outer corners, rows inside stay square and share hairlines, so connected buttons never carry separate rounded corners; the notes card uses the same radius and edge. Each date row is a single button whose arrow is only an icon, sharing the row press feedback without its own circular highlight or focus ring. The date picker follows the same style too: a bottom sheet on narrow screens and a centered dialog on wide ones, keeping the year, month and day wheels, opening on the currently selected date, and putting Cancel and Confirm at the bottom. Pace check uses a two-option segmented switch, with a description always shown below it: when on, it compares the start and due dates with elapsed time to show whether you are ahead or behind.

Open a goal to see a tinted header card in the goal colour with an icon watermark, status, large progress figure, and, at the bottom, a Due tag with the due date and how many days remain (Due today on the day itself, or N days overdue once past). The start date is not repeated in details. With Pace check on, the card below the header shows a short comparison such as “Behind schedule · 80% elapsed” alongside alerts like “Due soon”. Notes have their own card only when entered, followed by linked tasks. Use the system Back action to return to the overview.

**Linked tasks**

Choose New or Link at the top right of the card, or use either button in the empty state. Select a title to open the task in NextTodo, or select the checkbox at the left to complete it; the two controls are independent. Use the ⋯ button at the right to move or remove the link; its tooltip names Manage link and the task.

Drag a task title to reorder it. On a phone, press and hold first. Drag near the top or bottom to scroll. Press Esc to cancel, or focus a title and use Alt + ↑ / ↓ to move it. Filtered-out tasks keep their positions. The order is saved for this goal only and does not affect Next or folders. Completed and archived goals keep their order.

All, Ready and Ended show their respective counts. Choose More for Waiting, Paused or Unscheduled. Unscheduled can overlap other filters, and Ended includes both completed and dropped tasks. These counts describe links, not just the tasks that count toward progress.

Active goals let you complete or restore a one-time task directly. Waiting tasks can also be checked under NextTodo's rules; paused, dropped and restricted tasks cannot. Repeating tasks say Complete this occurrence and advance to the next occurrence with their rules preserved; they do not count toward goal progress. Paused, completed and archived goals are read-only here: resume the goal first or change tasks in NextTodo. Each write checks the current task, link, permissions and recurring occurrence. If it fails, the displayed state stays unchanged and asks you to check.

The checkbox follows NextTodo's Use folder colours for tasks preference. When it is on or not yet set individually, the check takes the nearest colour from the task's folder and its ancestors (including renamed presets and custom hex colours), adjusts it for contrast in light and dark themes, and uses the matching borders, fills and tick colours for ready, waiting, paused, completed and dropped tasks. When the preference is off, it uses the theme's primary colour instead. Folder, colour and preference changes redraw the card; tasks without a folder colour still use the native task-row control directly.

The checkbox follows the current theme's controls family (default, glass, paper or plain) for its shape and press feedback, including the paper pen style and glass texture. Completion motion matches the built-in families: default and glass pop, paper draws a handwritten tick and strikes the title, and plain plays none. Reduced-motion settings turn these effects off. The plugin API currently exposes only the controls family, not a theme's separate done-effect setting; a custom theme that overrides that effect on its own may look different in the main list.

**Trends & history**

Choose the chart button to the right of the status switch on the overview to open Trends & history. All goals includes paused, completed and archived goals regardless of the overview filter or search. Select a single goal at the top to see just its history. Use Back to return to your place in the list.

Select 7, 30 or 90 days including today, or All. Switching goals keeps the date range. The summary shows tasks completed, days with completions and the highest daily count. Bars follow calendar dates. Gaps are not zeroes. Select How it works for counting rules.

Completed tasks appear newest first, with titles and completion times. All goals also shows each task’s goal. Select a task to open it in NextTodo. When several dates have records, select a bar to filter the list, use the arrows to move between active days, or select × to show all dates again. Page through longer lists at the top right of the card.

- One-time tasks need a current counted link, done status and a known completion time. Dates use the current time zone.
- If a goal has incomplete links or tasks outside your access, the entire goal is omitted. Any remaining records are shown as a verified subtotal.
- Only verifiable records up to now are shown. The current task count never determines historical percentages. Relinking, unlinking and changes to access can change available history. Missing evidence means “No records available.” History remains separate from a frozen snapshot after completion or archiving. No daily snapshots are stored.

**Folders and calendar**

Select a goal above the folder list to open its details. The local count includes readable tasks directly in this folder, not subfolders. Overall progress is the same as in Goals. If two folders have one counted task each and one is done, both show one link and 50% overall. Missing access never turns a partial count into a live score. Archived goals and goals with no visible links here take no space.

On the calendar, 🎯 means a goal is due. One mark counts all goals due on that date, e.g. 🎯2. Counts above 99 show 99+. Pausing keeps deadlines. Rescheduling, completion, archiving or deletion updates the old dates in the background. Only dates in Goals are used. Task dates, filters and marks from other plugins stay untouched.

Goals checks for changes about once a minute while NextTodo is open and on return to the app. Marks cover the first 2,000 distinct dates in chronological order. NextTodo shows only one mark per day and may prioritize a tag or an earlier plugin. Check goal details for full deadlines.

**Creating tasks**

Choose New on the Linked tasks card in goal details. Enter a title. The folder defaults to Root; tapping the folder row still opens the host’s folder picker to choose another folder, and cancelling or leaving it unpicked keeps the current selection. Once a folder is chosen, a clear button appears at the end of the row and returns the selection to Root. Then choose a start date and due date with the wheel dialog. The start date defaults to today and the due date to tomorrow; when the goal is also due today, the due date defaults to today. Only the Use goal dates switch itself is tapped: turning it on sets both dates to the goal’s start and due dates and locks them, and turning it off restores the dates you entered earlier; the row’s label and empty space stay inert, as with a normal switch. Create task adds one task to the chosen folder or Root and links it here. Select its title to manage reminders, repeats and dependencies in NextTodo.

If interrupted, return to Goals or goal details and choose Finish linking or Finish cleanup instead of creating another task. Recovery checks the original ID, never the title, and never creates or deletes a task. If missing, check sync and folder access. If you undid creation or no longer want the link, Dismiss recovery removes only the recovery record.

**How tasks count toward progress**

Link a task in goal details, or choose Link to goal from the More menu of a task. Every linked or newly created one-time task counts toward progress when completed, and completed tasks count immediately. Cancel before saving to discard the changes.

Progress uses the share of completed eligible one-time tasks. Waiting and paused tasks remain in the total. Dropped, deleted and repeating tasks are excluded. Tasks previously marked Linked only now count like any other link. Repeating tasks do not count toward progress. With no eligible tasks, there is no percentage. Pausing a goal does not stop its tasks from updating progress.

Each task has one destination. Under Linked tasks → Manage link, confirm a move or unlink it. Linking leaves titles, folders, repetition and dependencies intact.

**Progress and remaining work**

Turn Pace check on or off when creating or editing a goal. Off by default (deadlines only, no pace verdict). When on and with different start and due dates, compare against elapsed time: the elapsed share is full calendar days divided by the total including both dates, 0% on the first day and 100% the day after the deadline. A difference of exactly 10 percentage points either way is on track. At 40% progress and 60% time elapsed, you are 20 percentage points behind.

An unmet goal is due soon with 1–3 days left including today. A stall takes 7 full calendar days without progress, excluding today and the day of the last gain. Only counted task completions qualify, never renames. No reliable date means no stall warning. No pace verdict appears before the start, after the deadline, while paused, once the target is met or with incomplete data.

While progress is incomplete, goal cards show how many tasks remain beside the completed and total counts. Goals sends no system notifications.

**Goals overview**

Select a goal card for details. Right-click the card on a computer or press and hold it on a phone to open the same More menu as in goal details. You can edit, pause, archive or delete an active goal. Available actions depend on the goal’s status. With a keyboard, focus the card and press Shift + F10.

The status bar at the top of the Goals overview stays fixed, transparent over the host canvas, while the list below scrolls on its own.

A centered host segmented control, the same one the Countdown community plugin uses, switches between Active, Paused, Completed and Archived with a sliding mark; narrow English labels are shortened. Switching keeps the control in place and redraws only the list below. Paused, completed and archived views omit active goals.

Cards share the host radius, surface and soft edge shadow. Regular cards show completed and total task counts beside the percentage. The bar tracks overall progress. Completed and archived goals retain their snapshots. The card highlights one key status; open it for the full details.

Pages use the same light motion as the Countdown community plugin: lists slide in from the switch direction, goal details slide in from the right and the list slides back on return; details menus, trend changes, completed tasks, dialog fields and panel content also fade or lift in briefly. These animations turn off when reduced motion is requested.

Goal cards and details show a waiting reason when a goal cannot move forward directly, such as prerequisites, a future start time, completion to confirm or no task ready. Only visible prerequisites are named. Completing or undoing a prerequisite updates the message as NextTodo changes task status. NextTodo determines what counts as ready; tasks assigned only to others, read-only, paused or archived do not.

**Goal information on tasks**

Open a linked task to see the full goal name and progress. Choose View goal to go straight to that goal. When access narrows, the panel hides goal information for inaccessible tasks and keeps their links.

Task badges show up to 8 characters. After a rename, relink, unlink, archive or deletion, Goals updates only its own changed badges, never the original task or other plugins’ badges. The background checks about once a minute while NextTodo is open and on return to the app. Badges may lag behind; the panel and progress do not depend on them. This version requires NextTodo plugin API 1.6 or later in the 1.x series.

**Completing, archiving and deleting goals**

Reaching 100% does not automatically finish a goal. On an active, verifiable goal, cards and details show Confirm completion as the main action. A click re-reads the goal and scoring evidence, then asks for confirmation. Cancelling, or changes to data or access while prompting, write nothing. Completion refreshes counts and offers View completed. Reopening clears the summary and recalculates live; confirming again freezes a new snapshot. Archiving preserves progress and the previous status. Deleting a goal permanently removes the goal and its links, not the native tasks. If cleanup is interrupted, you can resume it later.

After you confirm completion, a memorial card shows the goal name, confirmation date and final progress. A valid start date adds inclusive calendar days from start to confirmation in the account time zone. The first confirmation may have a short transition, which is off on later views or with reduced motion. Archiving a completed goal keeps its card. Archiving alone or reaching 100% without confirmation does not create one.

NextTodo stores your goals in plugin storage (1 MB total). If saving fails, keep the editor open and retry. If the goal has changed elsewhere, copy your changes before reopening it to review the latest version. Avoid editing the same goal on multiple devices at once.

## Permissions

Read tasks, folders and sharing: verify selections and folder access, calculate progress and explain waits. Links and temporary recovery records store identifiers, role, time and step, never task text.

Modify tasks and folders: only to add one task to the chosen folder or Root when you submit, or to update the completion status of the task you check in goal details, restore it as incomplete, or complete a repeating task's current occurrence. Titles, dates, folders, repetition rules, dependencies and other tasks are not edited. You can limit access to specific folders. Goals never recreates or deletes tasks on undo, unlinking or deleting a goal.

If a task is missing without proof of deletion, its link is kept and the affected total is hidden. Restore folder access to recalculate, or unlink an obsolete reference manually.
