export function createLiveRecapScheduler({ meetings, provider, summarize, publish, intervalMs = 45_000 }) {
  let timer;
  let job;
  const snapshots = new Map();
  const signature = meeting => [meeting.recapTemplate, meeting.notes.length, meeting.transcript.length,
    meeting.notes.slice(-40), meeting.transcript.slice(-40)].join('|');

  function clear() {
    clearInterval(timer);
    timer = undefined;
  }

  async function run(id, automatic = false) {
    if (job?.id === id) {
      if (automatic) return null;
      return job.promise;
    }
    if (!meetings.isActive(id)) {
      if (automatic) return null;
      throw new Error('Ringkasan langsung hanya tersedia selama rapat aktif.');
    }
    const meeting = meetings.get(id);
    if (!meeting.notes.trim() && !meeting.transcript.trim()) {
      if (automatic) return null;
      throw new Error('Tambahkan catatan atau transkrip sebelum membuat ringkasan langsung.');
    }
    const before = signature(meeting);
    const promise = (async () => {
      const config = await provider();
      const template = meetings.template(meeting.recapTemplate);
      const body = await summarize(meeting, config, template);
      if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
      const recap = meetings.saveLiveRecap(id, body);
      snapshots.set(id, before);
      publish(id, recap);
      return recap;
    })();
    const current = { id, promise };
    job = current;
    try { return await promise; } finally { if (job === current) job = undefined; }
  }

  function schedule(id) {
    if (timer || !meetings.liveRecapEnabled() || !meetings.isActive(id)) return;
    const meeting = meetings.get(id);
    if (!meeting.notes.trim() && !meeting.transcript.trim()) return;
    timer = setInterval(async () => {
      if (!meetings.liveRecapEnabled()) { clear(); return; }
      const active = meetings.active();
      if (!active || active.id !== id) { clear(); return; }
      if (job) return;
      const current = meetings.get(id);
      if (!current.notes.trim() && !current.transcript.trim()) return;
      const value = signature(current);
      if (snapshots.get(id) === value) return;
      snapshots.set(id, value);
      await run(id, true).catch(() => {});
    }, intervalMs);
  }

  return { run, schedule, clear, forget: id => snapshots.delete(id) };
}
