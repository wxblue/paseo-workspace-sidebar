Workspace Sidebar groups agent sessions by host, project and workspace. Each workspace has its own row, even with a single session. It shows the branch or folder name followed by the optional workspace title. Collapsing a workspace, project or host keeps its most urgent status visible.

## Setup

Requires Paseo 0.20.0 or later. Select **Workspaces and sessions** in **Settings → Sidebar → Sidebar view**. The host needs npm for Git installation and the Paseo CLI for session renaming and project removal.

## Using the sidebar

- Search by project, branch, workspace, session or label. Combine filters for hosts, projects, providers, status and labels. Selected labels match any of the names across hosts. **Unlabelled** includes workspaces without labels.
- Workspaces without a project appear under **Ungrouped** on their host. This device remembers collapsed rows. Use the double arrows to expand or collapse everything. The target button reveals your current session or workspace without clearing your filters.
- Open **Session activity** to find requests for input, unread errors and unread replies by host. Select a session to open it. Running sessions and background work are listed separately from the pending count.
- **Sort and display** lets you order projects, workspaces and sessions independently. Choose alphabetical or recent activity at any level, or creation time for workspaces and sessions. Pinned items come first. Git line counts are on by default on desktop and off in compact layouts.
- Sending a prompt and completing a reply successfully update recent activity. Streaming and renames leave the order unchanged. The plugin host keeps session IDs and completion times in memory. Other hosts use live completion events. Session sorting reads last prompt times from session metadata. Sorting stores no message content.
- Click **⋮**, right-click or long-press a row to open its menu. Copy paths and branch names, assign labels, pin items or rename them. Clear the workspace title to show only the branch or folder. Right-click or long-press a host heading to change its color.
- Choose **Select** on a workspace or Shift-click to start selecting across projects and hosts. Shift-click again to select a visible range. Archive confirmation includes hidden selections. Active workspaces are skipped and remaining items can be retried.
- **Remove project** archives the project's workspaces and sessions, stops running agents and closes terminals. Check the host, path and affected counts before confirming. A changed workspace or session list requires a new confirmation. Files remain on disk.

## Label sync and local access

Opening the sidebar automatically starts a subscription to the label catalog on the host running this plugin. This keeps names, colors and label filters in sync, even when the filter panel is closed. Your device remembers label filters, label visibility and host colors.

The plugin SDK supports assigning labels. For catalog operations, the plugin server reads `paseo.pid` in the Paseo home directory and connects through Paseo's official Node client. It uses a local named pipe or Unix socket when the daemon provides one. Only older daemons without this endpoint require reading `local-credential` for TCP loopback authentication. The connection grants daemon access and is used only for the label catalog. The plugin verifies the daemon identity and never sends credentials to the sidebar, AI providers or other hosts.

**Filter → Manage labels** lets you rename, recolor or delete a label across workspaces on the displayed host. Check the affected workspace count before confirming deletion. These operations use short-lived connections. The subscription ends when the view unmounts or the plugin unloads. If the catalog is unavailable, you can still assign and filter labels, with colors derived from their names.

## AI rename

Renaming and project removal are limited to the host serving the sidebar. **AI rename** uses the selected session's 10 most recent substantive user messages, up to 3,000 characters in total. It sends them to the host's metadata model provider, which may be external. Choose the source session if a workspace has several. Generation and saving run in the background. A spinner marks the row until the operation finishes. Failures can be retried. The plugin saves workspace titles through the SDK and session names through the Paseo CLI.
