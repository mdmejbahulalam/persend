// What the public site says. `available: false` is shown as "In development" — never claim more than ships.
export const FEATURES = [
  { title: "Departments and people", available: true, body: "Mirror how your company is organised, and find anyone in a searchable directory with roles, titles and status." },
  { title: "Secure workspaces", available: true, body: "Each organization's data is isolated down to the database, with role-based permissions you control and revocable sessions." },
  { title: "Invitations and roles", available: true, body: "Invite colleagues by email or link, choose what they can do, and suspend access the moment you need to." },
  { title: "Channels and direct messages", available: true, body: "Public and private channels, direct and group conversations, threads, reactions and mentions, delivered in real time." },
  { title: "Files and announcements", available: true, body: "Share documents with permission-checked access, and publish announcements people can acknowledge." },
  { title: "Search and notifications", available: true, body: "Find messages, people and files you are allowed to see, and get told when someone needs you." },
  { title: "Projects and tasks", available: true, body: "Plan work as lists, boards and calendars, connected to the conversations about it." },
  { title: "Meetings", available: true, body: "Audio and video calls with screen sharing, inside the same workspace." },
  { title: "Integrations", available: false, body: "Connections to calendars, developer tools and document services, shown as connected only when they are." },
];
export const PLANS = [
  { name: "Free", body: "For small teams getting organised." },
  { name: "Starter", body: "For growing teams that need more room." },
  { name: "Business", body: "For larger organizations with advanced administration." },
  { name: "Enterprise", body: "For custom limits, security and commercial terms." },
];
export const FAQ = [
  ["Can I use PerSend today?", "You can create a workspace, invite colleagues and talk in channels and direct messages, share files and publish announcements, manage projects and tasks, and meet by audio and video."],
  ["Is my organization's data separated from others?", "Yes. Every record belongs to one organization and the database itself refuses cross-organization access."],
  ["Is there a mobile or desktop app?", "Not yet. PerSend works in the browser, including on phones."],
  ["What will it cost?", "Plan prices haven't been announced. Creating a workspace is free today."],
];
