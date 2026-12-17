---
"@adminigloo/feedback": minor
---

The board, after the staging walk of 2026-12-16:

- Archiving from the ticket panel is no longer silent: the card leaves the board at once (the sweep count follows), the panel closes, and a notice says "FB-00002 archived." with "Show archived tickets". With archived tickets showing, the card stays and turns dashed instead.
- "Add tickets" on an epic asks for archived tickets too and says why one isn't offered: "FB-00002 is archived; unarchive it to add it." instead of "No tickets match that."
- The empty board says "Nothing open. N archived" (the count opens the archive) instead of "No feedback yet" while the archive holds tickets. The board answer carries `archivedCount`.
- A confirm that deletes ("Delete it", "Move them and delete") is red (`.aib-tool-destructive`), not the primary teal.
- On phones (560px and under) the filter menus sit behind one "Filters (N)" button instead of wrapping to five rows; wider screens see every menu as before.

For an app's audit log, `onEvent` is also told `ticket.archived`, `ticket.unarchived`, `ticket.assigned` (with the assignee), `epic.created`, `epic.status_changed` (from and to), `epic.tickets_changed` (added and removed) and `epic.deleted`, each with the staff member's `userId`. A no-op (archiving an archived ticket, a status set to what it already is) tells nobody. `feedbackAlertsFor` raises nothing for the new types.
