// Synthetic metadata only. No harness paths or session discovery in M1a.
function session(source, sessionId) {
  return {
    source, sessionId, location: `fixture://${source}/${sessionId}`,
    title: 'Repeat orders', activityAt: '2026-12-31T02:15:00Z',
  };
}

export const reporting = {
  project: 'Reporting',
  task: { title: 'Correct repeat orders', objective: 'Keep stores separate' },
  conversations: [
    { conversation: 'Counting rule', sessions: [session('alpha', 'start'), session('alpha', 'continued')] },
    { conversation: 'Export review', sessions: [session('beta', 'start')] },
  ],
};

export function unassigned(project) {
  return {
    project, task: null,
    conversations: [{ conversation: 'Open questions', sessions: [session('beta', 'notes')] }],
  };
}
