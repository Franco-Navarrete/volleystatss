# Architecture decisions
- Integrated scouting resolves UI results through the shared rally-result module before recording; legacy option keys are not sporting event types. Why: all screen variants must agree on point versus continuity without rewriting history.

- Active live-coach matches use versioned `live_match_sessions` with a single explicitly assigned scorer and transactional idempotent audited commits; historical `app_state` copies cannot prove authorship, so activation is administrator-only from a stored source.
- Coach live reads and note states use match-scoped RLS plus authenticated server functions; never grant a coach access to another user's complete `app_state` or use the coach screen to invoke scorer controls.
- Live sessions carry a `scouting_mode` (individual/shared) and per-session `live_match_participants` permissions resolved server-side by `live_match_permissions`; writes (commits, notes) must check those effective permissions, never just the scorer id.
- In-device coach analysis reuses CoachLiveDashboard from the authorized scouting screen without unmounting its controls; independent shared reads remain session-scoped. Why: choosing a view must neither lose an unfinished rally nor grant live-session permissions.
- Live tactical filters annotate full event context before selection and reuse verified sporting calculations; incomplete setting records and unknown K1/K2 phases are not presented as observed attacks or inferred certainty.

- Coach access is modeled through `team_coaches`; team ownership remains unchanged so one user can coach multiple assigned teams safely.
- Local scouting recognizes authenticated team-list management flags as well as ownership; an active shared session still requires its explicit write permission. Why: assigned coaches must not be mistaken for unrelated visitors.
- Public player enrollment uses short revocable random codes backed by legacy UUID compatibility and validated database RPCs; public clients never receive team or user identifiers beyond safe team branding.
- Player birth dates are stored as dates and public registration writes only through the validated security-definer RPC.
- Invitations use team_invitations (multi-use by default, 7-day expiry) creating pending team_members + player_profiles via request_team_membership; coaches approve with review_team_membership, which links a players row so stats never duplicate. Photos are compressed data URLs because public buckets are blocked.
- Invitation signups always get the global 'player' app_role, assigned server-side in request_team_membership (team_invitations.intended_role is constrained to 'player'); admin/coach roles are only granted by admins, and users without coach signals default to the player panel.
- Admin club/user directory reads go through service_role-only SQL functions (admin_club_directory, admin_club_users, admin_user_search) called from admin-verified server functions, paginated server-side so it scales to thousands of users.
- Player careers aggregate all `players` rows sharing a `user_id` (computed server-side from app_state in player-career.server.ts); public profiles at /player/$alias exist only when player_profiles.visibility='public' and never expose birth date. Why: one permanent identity across clubs without duplicating stats.

- Reception quality never decides rally continuity outside `reception-flow`; pre-serve regulatory validation (`position-validation`) is separate from tactical formations, and per-team reception plans live on the team (`receptionPlans`) without touching the rotation order. Why: both scouting flows must agree, and tactics must never alter serve order.
