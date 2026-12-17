const $ = id => document.getElementById(id);
const api = window.sela;
const day = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
const time = new Intl.DateTimeFormat('id-ID', { timeStyle: 'short' });
const date = event => new Date(event.allDay ? `${event.start}T00:00:00` : event.start);
let last;

export function eventSchedule(event) {
  return `${day.format(date(event))} · ${event.allDay ? 'Sepanjang hari' : time.format(date(event))}`;
}

export function initCalendar(startEvent, joinEvent) {
  let busy = false;
  const controls = ['google-calendar-connect', 'google-calendar-disconnect', 'ics-calendar-import',
    'outlook-calendar-connect', 'outlook-calendar-disconnect', 'ics-calendar-remove',
    'calendar-feed-save', 'calendar-feed-remove', 'refresh-calendar'].map($);
  const providers = ['google', 'outlook'];

  function update(view) {
    const connected = view.googleConnected || view.outlookConnected || view.imported || view.subscribed;
    $('google-calendar-state').textContent = view.googleConnected ? 'Terhubung · baca saja' : 'Tidak terhubung';
    $('google-calendar-connect').textContent = view.googleConnected ? 'Hubungkan ulang' : 'Hubungkan';
    $('google-calendar-disconnect').hidden = !view.googleConnected;
    $('outlook-calendar-state').textContent = view.outlookConnected ? 'Terhubung · baca saja' : 'Tidak terhubung';
    $('outlook-calendar-connect').textContent = view.outlookConnected ? 'Hubungkan ulang Outlook' : 'Hubungkan Outlook';
    $('outlook-calendar-disconnect').hidden = !view.outlookConnected;
    $('ics-calendar-state').textContent = view.imported ? 'File diimpor' : 'Belum ada file';
    $('ics-calendar-import').textContent = view.imported ? 'Ganti file .ics' : 'Impor .ics';
    $('ics-calendar-remove').hidden = !view.imported;
    $('feed-calendar-state').textContent = view.subscribed ? 'Tautan tersimpan · baca saja' : 'Belum ada tautan';
    $('calendar-feed-save').textContent = view.subscribed ? 'Ganti tautan' : 'Simpan tautan';
    $('calendar-feed-remove').hidden = !view.subscribed;
    $('refresh-calendar').hidden = !connected;
    $('calendar-state').textContent = view.errors.length ? 'Sebagian atau seluruh jadwal gagal dimuat.'
      : view.events.length ? '' : connected ? 'Tidak ada acara dalam 14 hari ke depan.' : 'Hubungkan kalender untuk melihat jadwal di sini.';
    $('calendar-error').textContent = view.errors.join(' ');
    const serialized = JSON.stringify(view.events);
    if (last === serialized) return;
    last = serialized;
    $('calendar-events').replaceChildren(...view.events.map(event => {
      const card = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = event.title;
      const when = document.createElement('time');
      when.dateTime = event.start;
      when.textContent = eventSchedule(event);
      const actions = document.createElement('div');
      actions.className = 'actions';
      const button = (name, action) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = name;
        element.setAttribute('aria-label', `${name}: ${event.title}`);
        element.addEventListener('click', action);
        return element;
      };
      if (event.join) actions.append(button('Gabung', joinEvent(event.id)));
      actions.append(button('Mulai catatan', startEvent(event.id)));
      card.append(title, when, actions);
      return card;
    }));
  }

  async function run(action, message = '', authorizing = '') {
    if (busy) return;
    busy = true;
    const focus = document.activeElement;
    for (const control of controls) control.disabled = true;
    for (const provider of providers) $(`${provider}-calendar-cancel`).hidden = provider !== authorizing;
    $('calendar-error').textContent = '';
    $('calendar-settings-status').textContent = message;
    try {
      const view = await action();
      if (view) update(view);
    } catch (error) {
      const detail = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      $('calendar-error').textContent = detail;
      if (!$('settings').open) $('calendar-state').textContent = detail;
    } finally {
      const active = document.activeElement;
      for (const control of controls) control.disabled = false;
      const fromCancel = providers.some(provider => active === $(`${provider}-calendar-cancel`));
      for (const provider of providers) $(`${provider}-calendar-cancel`).hidden = true;
      $('calendar-settings-status').textContent = '';
      busy = false;
      if (controls.includes(focus) && (active === document.body || active === $('settings') || fromCancel)) {
        const fallback = focus.id.startsWith('google') ? 'google-calendar-connect'
          : focus.id.startsWith('outlook') ? 'outlook-calendar-connect'
            : focus.id.startsWith('calendar-feed') ? 'calendar-feed-save' : 'ics-calendar-import';
        const target = focus.hidden ? $(fallback) : focus;
        if (!target.closest('[hidden], dialog:not([open])')) target.focus();
      }
    }
  }

  $('google-calendar-connect').addEventListener('click', () => void run(api.connectGoogleCalendar, 'Pilih klien OAuth, lalu izinkan akses di browser.', 'google'));
  $('google-calendar-cancel').addEventListener('click', () => { void api.cancelGoogleCalendar(); });
  $('google-calendar-disconnect').addEventListener('click', () => {
    if (confirm('Putuskan Google Calendar di perangkat ini? Catatan rapat yang sudah tersimpan tetap ada.')) void run(api.disconnectGoogleCalendar);
  });
  $('outlook-calendar-form').addEventListener('submit', event => {
    event.preventDefault();
    void run(() => api.connectOutlookCalendar({ clientId: $('outlook-client').value, tenantId: $('outlook-tenant').value }),
      'Izinkan akses baca-saja di browser.', 'outlook');
  });
  $('outlook-calendar-cancel').addEventListener('click', () => { void api.cancelOutlookCalendar(); });
  $('outlook-calendar-disconnect').addEventListener('click', () => {
    if (confirm('Putuskan Outlook Calendar di perangkat ini? Catatan rapat yang sudah tersimpan tetap ada.')) void run(api.disconnectOutlookCalendar);
  });
  $('ics-calendar-import').addEventListener('click', () => void run(api.importCalendar, 'Membuka file kalender…'));
  $('ics-calendar-remove').addEventListener('click', () => {
    if (confirm('Lepas salinan kalender dari Sela? File asli dan catatan rapat tetap ada.')) void run(api.removeCalendar);
  });
  $('calendar-feed-form').addEventListener('submit', event => {
    event.preventDefault();
    void run(async () => {
      const view = await api.subscribeCalendar($('calendar-feed').value);
      $('calendar-feed').value = '';
      return view;
    }, 'Membaca tautan kalender…');
  });
  $('calendar-feed-remove').addEventListener('click', () => {
    if (confirm('Lepas tautan kalender dari Sela? Acara pada kalender asal tetap ada.')) void run(api.unsubscribeCalendar);
  });
  $('settings').addEventListener('close', () => { $('calendar-feed').value = ''; });
  $('refresh-calendar').addEventListener('click', () => void run(() => api.calendar(true), 'Memuat kalender…'));
  window.addEventListener('focus', () => { if (!$('new-meeting').hidden) void run(() => api.calendar()); });
  void run(() => api.calendar());
}
