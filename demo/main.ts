import { InlineChangeEditor } from "@/InlineChangeEditor";
import type { EditorUser } from "~/types/InlineChangeEditor";
import "./style.css";

const editorElement = document.querySelector<HTMLElement>("#editor");
const trackChanges = document.querySelector<HTMLInputElement>("#track-changes");
const showChanges = document.querySelector<HTMLInputElement>("#show-changes");
const showBlockMarkers = document.querySelector<HTMLInputElement>("#show-block-markers");
const differentialColors = document.querySelector<HTMLInputElement>("#differential-colors");
const cleanupEmptyShells = document.querySelector<HTMLInputElement>("#cleanup-empty-shells");
const allowEditingOtherUsersChanges = document.querySelector<HTMLInputElement>(
  "#allow-editing-other-users-changes",
);
const userSwitcher = document.querySelector<HTMLSelectElement>("#user-switcher");

if (!editorElement) {
  throw new Error("Editor element not found");
}

if (!trackChanges) {
  throw new Error("Track changes checkbox not found");
}

if (!showChanges) {
  throw new Error("Show changes checkbox not found");
}

if (!showBlockMarkers) {
  throw new Error("Show block markers checkbox not found");
}

if (!differentialColors) {
  throw new Error("Differential colors checkbox not found");
}

if (!cleanupEmptyShells) {
  throw new Error("Cleanup empty shells checkbox not found");
}

if (!allowEditingOtherUsersChanges) {
  throw new Error("Allow editing other users' changes checkbox not found");
}

if (!userSwitcher) {
  throw new Error("User switcher not found");
}

const demoUsers = new Map<string, EditorUser>([
  ["user1", { id: "user1", name: "Smitty Werbenjägermanjensen" }],
  ["user2", { id: "user2", name: "Amelia Earhart" }],
  ["user3", { id: "user3", name: "Charles Lindbergh" }],
  ["user4", { id: "user4", name: "Bessie Coleman" }],
  ["user5", { id: "user5", name: "Katherine Johnson" }],
]);

function selectedUser(id: string) {
  const user = demoUsers.get(id);
  if (!user) {
    throw new Error(`Unknown demo user: ${id}`);
  }
  return user;
}

const tracker = new InlineChangeEditor(editorElement, {
  tracking: { enabled: true },
  display: {
    showChanges: showChanges.checked,
    showBlockMarkers: showBlockMarkers.checked,
    differentialColors: differentialColors.checked,
  },
  changes: {
    cleanupEmptyShells: cleanupEmptyShells.checked,
    allowEditingOtherUsersChanges: allowEditingOtherUsersChanges.checked,
  },
  user: selectedUser(userSwitcher.value),
  markers: {
    tags: { ins: "ins", del: "del" },
    classes: { ins: "ice-insert", del: "ice-delete" },
  },
});

trackChanges.checked = tracker.getOption("tracking").enabled;
trackChanges.addEventListener("change", () => tracker.toggleEnabled(trackChanges.checked));

showChanges.checked = tracker.getOption("display").showChanges;
showChanges.addEventListener("change", () => tracker.setShowChanges(showChanges.checked));

showBlockMarkers.checked = tracker.getOption("display").showBlockMarkers;
showBlockMarkers.addEventListener("change", () =>
  tracker.setShowBlockMarkers(showBlockMarkers.checked),
);

differentialColors.checked = tracker.getOption("display").differentialColors;
differentialColors.addEventListener("change", () =>
  tracker.setDifferentialColors(differentialColors.checked),
);

cleanupEmptyShells.checked = tracker.getOption("changes").cleanupEmptyShells;
cleanupEmptyShells.addEventListener("change", () =>
  tracker.setCleanupEmptyShells(cleanupEmptyShells.checked),
);

allowEditingOtherUsersChanges.checked = tracker.getOption("changes").allowEditingOtherUsersChanges;
allowEditingOtherUsersChanges.addEventListener("change", () =>
  tracker.setAllowEditingOtherUsersChanges(allowEditingOtherUsersChanges.checked),
);

userSwitcher.value = tracker.getOption("user").id;
userSwitcher.addEventListener("change", () => tracker.setUser(selectedUser(userSwitcher.value)));

const acceptAllChanges = document.querySelector<HTMLButtonElement>("#accept-all-changes");
acceptAllChanges?.addEventListener("click", () => tracker.acceptAll());

const declineAllChanges = document.querySelector<HTMLButtonElement>("#decline-all-changes");
declineAllChanges?.addEventListener("click", () => tracker.rejectAll());

const listPendingChanges = document.querySelector<HTMLButtonElement>("#list-pending-changes");
listPendingChanges?.addEventListener("click", () => {
  console.log("Pending changes", tracker.getChanges());
});

console.log("tracking", tracker.getOption("tracking"));
console.log("user", tracker.getOption("user"));
console.log("display", tracker.getOption("display"));
console.log("changes", tracker.getOption("changes"));
console.log("markers", tracker.getOption("markers"));
console.log("formatMarkerDescription", tracker.getOption("formatMarkerDescription"));
