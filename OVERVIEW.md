Workspace Sidebar groups Paseo sessions under their workspaces and projects. Workspace rows show the branch or folder name, followed by the workspace title in parentheses when present. Select **Workspaces and sessions** under **Settings → Sidebar → Sidebar view**.

With multiple hosts, each host has its own section. Right-click or long-press a host heading to choose its background color on this device. Select Blue to restore the default.

Search the sidebar by project, workspace, branch, or session, and filter by host, project, provider, or session status. Session rows show the provider icon and a live status mark. A collapsed workspace shows the same aggregate status as Paseo's default sidebar.

Hover over a workspace or session to pin it within its group, rename it, or open archive confirmation. The **…** menu also includes AI rename. For a workspace with several sessions, select the conversation to use. Clear a workspace title to show only its branch or folder name.

Requires Paseo 0.20.0 or later. AI rename sends the 10 most recent substantive user messages from the selected conversation (up to 3,000 characters in total) to a provider selected by the host's metadata generation settings. Session rename uses the Paseo CLI on the daemon serving the sidebar contribution. Rename actions are scoped to that daemon.
