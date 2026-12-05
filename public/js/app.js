// ── Ortho Record App v3 ──
const APP = {
  tab: 'surgery',
  subMat: 'matRec',
  subSx: 'sxList',
  // material slide index: 0=selfPay,1=opCode,2=matRec,3=codeRec,4=estimate
  matSlideIdx: 2,
  MAT_SUBS: ['selfPay','opCode','matRec','codeRec','estimate'],
  CLINIC_REC_ORDER: ['外泌體','PRP','增生','玻尿酸','震波','門診護具'],
  CLINIC_SELF_ORDER: ['門診護具','外泌體','PRP','增生','玻尿酸','震波'],
  _swipeStartX: 0, _swipeStartY: 0, _swiping: false,

  // ── Init ──
  async init() {
    console.log('[APP] init start');
    SHEETS.initCache();
    document.getElementById('loading').style.display = 'flex';
    try {
      await AUTH.init();
    } catch(e) {
      console.error('[APP] AUTH.init failed:', e);
    }
    console.log('[APP] AUTH done, ok:', AUTH.ok);
    try { this.bindTabs(); } catch(e) { console.error('[APP] bindTabs:', e); }
    try { this.bindSubTabs(); } catch(e) { console.error('[APP] bindSubTabs:', e); }
    try { this.bindMatSwipe(); } catch(e) { console.error('[APP] bindMatSwipe:', e); }
    try { this.bindTabSwipe(); } catch(e) { console.error('[APP] bindTabSwipe:', e); }
    try { this.bindModalSwipe(); } catch(e) { console.error('[APP] bindModalSwipe:', e); }
    document.getElementById('fab').addEventListener('click', () => this.fabClick());
    document.getElementById('loading').style.display = 'none';
    console.log('[APP] loading hidden, AUTH.ok:', AUTH.ok);
    if (!AUTH.ok) {
      console.log('[APP] showing auth screen');
      document.getElementById('auth-screen').style.display = 'flex';
      document.getElementById('app').style.display = 'none';
    } else {
      console.log('[APP] calling onAuthSuccess');
      try { this.onAuthSuccess(); } catch(e) { console.error('[APP] onAuthSuccess failed:', e); }
    }
    console.log('[APP] init complete');
  },


  onAuthSuccess() {
    console.log('[APP] onAuthSuccess start');
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('app').style.display = 'flex';
    console.log('[APP] app display set to flex');
    try { SHEETS.loadCategories(); } catch(e) { console.error('[APP] loadCategories:', e); }
    try { this.switchTab('surgery', false); } catch(e) { console.error('[APP] switchTab:', e); }
    this.syncCalendar();
    console.log('[APP] onAuthSuccess done');
    Promise.all([SHEETS.loadTrackRecords(), SHEETS.loadClinicRecords()]).catch(()=>{});
    this._todaySet = new Set();
    SHEETS.loadTodayRecs().then(recs => {
      recs.forEach(r => this._todaySet.add(r.type + ':' + r.id));
    }).catch(()=>{});
  },

  // ── Helpers ──
  fmt(v) { return v ? Number(String(v).replace(/,/g,'')).toLocaleString() : ''; },
  fmtP(v) { const n = this.fmt(v); return n ? '$'+n : ''; },
  _esc(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  uid() { return Math.random().toString(36).substring(2,10); },
  nowMonth() { const n=new Date(); return `${n.getFullYear()}/${String(n.getMonth()+1).padStart(2,'0')}`; },
  today() { const n=new Date(); return `${n.getFullYear()}/${String(n.getMonth()+1).padStart(2,'0')}/${String(n.getDate()).padStart(2,'0')}`; },
  todayISO() { return new Date().toISOString().split('T')[0]; },

  _calendarQueueKey() {
    return 'ortho_calendar_dates:' + (AUTH.userInfo?.email || '');
  },

  queueCalendar(...dates) {
    const key = this._calendarQueueKey();
    try {
      const pending = this._calendarPending(key);
      for (const value of dates) {
        const date = this.toISO(value);
        const parsed = new Date(date);
        if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) {
          delete pending[date];
          pending[date] = crypto.randomUUID();
        }
      }
      localStorage.setItem(key, JSON.stringify(pending));
      this.syncCalendar();
    } catch (error) {
      this.toast('手術紀錄已寫入，無法儲存日曆同步清單');
    }
  },

  _calendarPending(key) {
    return JSON.parse(localStorage.getItem(key) || '{}');
  },

  async syncCalendar() {
    if (this._syncingCalendar) return;
    const status = document.getElementById('calendar-sync-status');
    if (!status) return;
    const key = this._calendarQueueKey();
    this._syncingCalendar = true;
    let synced = false;
    const started = performance.now();
    try {
      while (Object.keys(this._calendarPending(key)).length) {
        const pending = this._calendarPending(key);
        const [calendar, records] = await Promise.all([
          this._measureCalendarSync('Work 查找', () => ORTHO_CALENDAR.findWork()),
          this._measureCalendarSync('Sheets 讀取', () => SHEETS.loadCalendarSurgeryRecords()),
        ]);
        const failures = [];
        for (const [date, revision] of Object.entries(pending)) {
          const current = this._calendarPending(key);
          if (current[date] !== revision) continue;
          const names = records.filter(record => this.toISO(record.date) === date)
            .map(record => String(record.opName || '').trim() || '手術名稱未填');
          try {
            await ORTHO_CALENDAR.syncDay(calendar, date, names);
            synced = true;
          } catch (error) {
            failures.push(date + '：' + error.message);
            // 改期先排入新日。新日失敗時保留其後待同步的舊日，避免先移除舊報備。
            break;
          }
          const remaining = this._calendarPending(key);
          if (remaining[date] === revision) {
            delete remaining[date];
            localStorage.setItem(key, JSON.stringify(remaining));
          }
        }
        if (failures.length) throw new Error(failures[0]);
      }
      status.hidden = true;
      if (synced) {
        const notice = document.getElementById('calendar-sync-toast');
        if (notice) {
          clearTimeout(this._calendarToastTimer);
          notice.textContent = '日曆已同步';
          notice.classList.add('show');
          this._calendarToastTimer = setTimeout(() => {
            notice.classList.remove('show');
            notice.textContent = '';
          }, 2600);
        }
      }
    } catch (error) {
      status.querySelector('[role="status"]').textContent = 'Google 日曆尚未同步：' + error.message;
      status.hidden = false;
    } finally {
      this._syncingCalendar = false;
      if (synced || !status.hidden) {
        console.info('[日曆同步] 總耗時 ' + Math.round(performance.now() - started) + ' ms');
      }
    }
  },

  async _measureCalendarSync(label, task) {
    const started = performance.now();
    try {
      return await task();
    } finally {
      console.info('[日曆同步] ' + label + ' ' + Math.round(performance.now() - started) + ' ms');
    }
  },

  _todaySet: new Set(),
  _markAddedToday(type, fp) {
    this._todaySet.add(type + ':' + fp);
    return SHEETS.addNewRec(type, fp);
  },
  _isAddedToday(type, fp) {
    return this._todaySet.has(type + ':' + fp);
  },

  // 把各種日期格式轉成 YYYY-MM-DD（給 type="date" 用）
  toISO(s) {
    s = String(s||'').trim();
    if (!s) return '';
    // 中文日期：2026年6月15日 / 115年6月15日
    const cn = s.match(/^(\d{2,4})年(\d{1,2})月(\d{1,2})日?$/);
    if (cn) { let y=parseInt(cn[1]); if(y<1911)y+=1911; return `${y}-${String(cn[2]).padStart(2,'0')}-${String(cn[3]).padStart(2,'0')}`; }
    s = s.replace(/[\/\. ]/g, '-');
    if (/^\d{7}$/.test(s)) return `${parseInt(s.slice(0,3))+1911}-${s.slice(3,5)}-${s.slice(5,7)}`; // 民國7碼
    if (/^\d{8}$/.test(s)) return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;               // 西元8碼
    const m = s.match(/^(\d{2,4})-(\d{1,2})-(\d{1,2})$/);
    if (m) { let y=parseInt(m[1]); if(y<1911)y+=1911; return `${y}-${String(m[2]).padStart(2,'0')}-${String(m[3]).padStart(2,'0')}`; }
    return '';
  },
  // 去掉所有非數字／小數點（給 type="number" 用）
  cleanNum(s) { return String(s||'').replace(/[^0-9.]/g,''); },
  bumpMonth(inputId) {
    const el = document.getElementById(inputId);
    const m = String(el.value||'').trim().match(/^(\d{4})[\/\-](\d{1,2})$/);
    if (!m) return;
    let y = parseInt(m[1]), mo = parseInt(m[2]);
    mo++; if (mo > 12) { mo = 1; y++; }
    el.value = `${y}/${String(mo).padStart(2,'0')}`;
  },

  loading() { return '<div class="load-msg">載入中...</div>'; },
  empty()   { return '<div class="empty-state"><div class="empty-icon">📋</div><div>尚無紀錄</div></div>'; },
  err(e)    { return `<div class="empty-state"><div class="empty-icon">⚠️</div><div>${e.message}</div></div>`; },

  dateNum(d) {
    const p = d.split('/');
    return p.length>=3 ? parseInt(p[0])*10000+parseInt(p[1])*100+parseInt(p[2]) : 0;
  },
  getMonth(d) {
    const p = d.split('/');
    return p.length>=2 ? p[0]+'/'+p[1].padStart(2,'0') : d.substring(0,7);
  },
  groupByMonth(recs) {
    const map = {};
    recs.forEach(r => { const m=this.getMonth(r.date); (map[m]=map[m]||[]).push(r); });
    return Object.entries(map).sort((a,b)=>b[0].localeCompare(a[0]));
  },
  sortBrands(a,b) {
    const eA=/^[A-Za-z0-9]/.test(a), eB=/^[A-Za-z0-9]/.test(b);
    if(eA&&!eB) return -1; if(!eA&&eB) return 1;
    return a.localeCompare(b,'zh-TW');
  },
  // Truncate text for display
  trunc(s, max) {
    if(!s) return '';
    return s.length > max ? s.substring(0, max) + '…' : s;
  },
  // ── Row store (avoids HTML encoding issues in onclick) ──
  _rowStore: [],
  _storeRow(r) { this._rowStore.push(r); return this._rowStore.length - 1; },
  _clearStore() { this._rowStore = []; },
  _getRow(i) { return this._rowStore[i]; },


  // ── Tab routing ──
  bindTabs() {
    document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => this.switchTab(b.dataset.tab)));
  },

  _TAB_IDX: {material:0, surgery:1, clinic:2},

  switchTab(tab, animate=true) {
    this.tab = tab;
    this._clearStore();
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab===tab));
    document.getElementById('sub-mat').style.display = tab==='material' ? 'flex' : 'none';
    document.getElementById('sub-sx').style.display  = tab==='surgery'  ? 'flex' : 'none';
    document.getElementById('fab').style.display = tab==='surgery' ? 'flex' : 'none';
    // hdr-add-btn removed from header
    // Slide animation
    const inner = document.getElementById('tab-swipe-inner');
    const idx = this._TAB_IDX[tab] ?? 1;
    if(inner) {
      if(!animate) inner.style.transition = 'none';
      inner.style.transform = `translateX(${-idx * 100/3}%)`;
      if(!animate) setTimeout(() => inner.style.transition = '', 0);
    }
    // Load content
    if(tab==='surgery')  this.switchSx(this.subSx);
    else if(tab==='material') this.switchMat(this.subMat);
    else if(tab==='clinic')   this.loadClinic();
  },

  bindSubTabs() {
    document.querySelectorAll('#sub-mat .sub-tab').forEach(b => b.addEventListener('click', ()=>this.switchMat(b.dataset.sub)));
    document.querySelectorAll('#sub-sx .sub-tab').forEach(b => b.addEventListener('click', ()=>this.switchSx(b.dataset.sub)));
  },

  switchMat(sub) {
    this.subMat = sub;
    this._clearStore();
    document.querySelectorAll('#sub-mat .sub-tab').forEach(b => b.classList.toggle('active', b.dataset.sub===sub));
    const idx = this.MAT_SUBS.indexOf(sub);
    if(idx >= 0) {
      this.matSlideIdx = idx;
      this._applySlide(idx);
    }
    document.getElementById('fab').style.display = 'none'; // FAB only for surgery
    const loaders = { matRec:()=>this.loadMatRec(), selfPay:()=>this.loadSelfPay(), opCode:()=>this.loadOpCode(), codeRec:()=>this.loadCodeRec(), estimate:()=>this.loadEstimate() };
    loaders[sub]?.();
  },

  _applySlide(idx) {
    const inner = document.getElementById('mat-swipe-inner');
    if(inner) inner.style.transform = `translateX(${-idx * 20}%)`;
  },

  // ── Swipe gestures for material tabs ──
  bindMatSwipe() {
    const container = document.getElementById('mat-swipe-container');
    if(!container) return;
    let startX, startY, startIdx, dragging = false;

    container.addEventListener('touchstart', e => {
      if(e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startIdx = this.matSlideIdx;
      dragging = false;
    }, {passive: true});

    container.addEventListener('touchmove', e => {
      if(e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if(!dragging && Math.abs(dy) > Math.abs(dx) + 8) return; // vertical scroll
      if(!dragging && Math.abs(dx) > 8) dragging = true;
      if(!dragging) return;
      e.preventDefault();
      const pct = (dx / container.offsetWidth) * 100;
      const inner = document.getElementById('mat-swipe-inner');
      inner.style.transition = 'none';
      inner.style.transform = `translateX(${-startIdx * 20 + pct/5}%)`;
    }, {passive: false});

    container.addEventListener('touchend', e => {
      if(!dragging) return;
      const dx = e.changedTouches[0].clientX - startX;
      const inner = document.getElementById('mat-swipe-inner');
      inner.style.transition = '';
      if(Math.abs(dx) > 50) {
        const lastMatIdx = this.MAT_SUBS.length - 1;
        if(dx < 0) {
          // Left swipe (→ next)
          if(startIdx < lastMatIdx) {
            // Still within mat slides
            this.switchMat(this.MAT_SUBS[startIdx + 1]);
          } else {
            // At last sub-page: only switch big tab if edge swipe
            const EDGE = 30, sw = window.innerWidth;
            const isEdge = startX <= EDGE || startX >= sw - EDGE;
            if(isEdge) this.switchTab('surgery');
            else this._applySlide(startIdx);
          }
        } else {
          // Right swipe (→ prev)
          if(startIdx > 0) {
            // Still within mat slides
            this.switchMat(this.MAT_SUBS[startIdx - 1]);
          } else {
            // At first sub-page: only switch big tab if edge swipe
            const EDGE2 = 30, sw2 = window.innerWidth;
            const isEdge2 = startX <= EDGE2 || startX >= sw2 - EDGE2;
            if(isEdge2) this.switchTab('clinic');
            else this._applySlide(startIdx);
          }
        }
      } else {
        this._applySlide(startIdx);
      }
      dragging = false;
    }, {passive: true});
  },

  // ── Cross-tab swipe ──
  // surgery: edge-only (has horizontal scroll table)
  // clinic:  full-page swipe (no horizontal scroll)
  bindTabSwipe() {
    const TAB_ORDER = ['material', 'surgery', 'clinic'];
    const self = this;

    const makeSwipeHandler = (pgId, edgeOnly) => {
      const pg = document.getElementById(pgId);
      if(!pg) return;
      let startX = null, startY = 0, dragging = false;

      pg.addEventListener('touchstart', e => {
        if(e.touches.length !== 1) return;
        const x = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        dragging = false;
        if(edgeOnly) {
          const EDGE = 30;
          const sw = window.innerWidth;
          if(x > EDGE && x < sw - EDGE) { startX = null; return; }
        }
        startX = x;
      }, {passive: true});

      pg.addEventListener('touchmove', e => {
        if(e.touches.length !== 1 || startX === null) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if(!dragging && Math.abs(dy) > Math.abs(dx) + 8) return;
        if(!dragging && Math.abs(dx) > 8) dragging = true;
        if(!dragging) return;
        const inner = document.getElementById('tab-swipe-inner');
        if(inner) {
          const curIdx = self._TAB_IDX[self.tab] ?? 1;
          const pct = (dx / pg.offsetWidth) * 100 / 3;
          inner.style.transition = 'none';
          inner.style.transform = `translateX(${-curIdx * 100/3 + pct}%)`;
        }
      }, {passive: true});

      pg.addEventListener('touchend', e => {
        if(!dragging || startX === null) return;
        const dx = e.changedTouches[0].clientX - startX;
        const inner = document.getElementById('tab-swipe-inner');
        if(inner) inner.style.transition = '';
        const curIdx = self._TAB_IDX[self.tab] ?? 1;
        if(Math.abs(dx) < 60) {
          if(inner) inner.style.transform = `translateX(${-curIdx * 100/3}%)`;
          dragging = false; return;
        }
        const curTab = self.tab;
        const TABS = ['material', 'surgery', 'clinic'];
        const ci = TABS.indexOf(curTab);
        if(dx < 0) {
          // Left swipe → next tab (circular)
          const nextTab = TABS[(ci + 1) % TABS.length];
          if(curTab === 'material') {
            self.switchTab('surgery');
          } else if(curTab === 'surgery') {
            self.switchTab('clinic');
          } else {
            // clinic → material (wrap)
            self.switchTab('material');
            setTimeout(() => self.switchMat('matRec'), 50);
          }
        } else {
          // Right swipe → prev tab (circular)
          if(curTab === 'material') {
            // material → clinic (wrap)
            self.switchTab('clinic');
          } else if(curTab === 'surgery') {
            self.switchTab('material');
            setTimeout(() => self.switchMat('estimate'), 50);
          } else {
            // clinic → surgery
            self.switchTab('surgery');
          }
        }
        dragging = false;
      }, {passive: true});
    };

    makeSwipeHandler('pg-surgery', true);  // edge-only: has horizontal scroll
    makeSwipeHandler('pg-clinic',  false); // full swipe: no horizontal scroll
  },





  // ── Swipe down to close any open modal ──
  bindModalSwipe() {
    // Only detail modal gets swipe-to-close
    document.querySelectorAll('.modal-sheet').forEach(sheet => {
      let startY = 0, dragging = false;
      const modal = sheet.closest('.modal-bd');
      if(!modal) return;
      const modalId = modal.id;
      if(modalId !== 'modal-detail') return; // only detail card

      // The scrollable content inside the sheet
      const scrollEl = sheet; // sheet itself is overflow-y:auto

      sheet.addEventListener('touchstart', e => {
        startY = e.touches[0].clientY;
        dragging = false;
      }, {passive: true});

      sheet.addEventListener('touchmove', e => {
        const dy = e.touches[0].clientY - startY;
        const scrollTop = sheet.scrollTop;
        // Only activate close-swipe when at top AND pulling down
        if(dy > 0 && scrollTop <= 2) {
          dragging = true;
          sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
          sheet.style.transition = 'none';
          // Don't prevent scroll since passive:true — sheet won't scroll further up
        }
        // If not at top: normal scroll, no close gesture
      }, {passive: true});

      sheet.addEventListener('touchend', e => {
        const dy = e.changedTouches[0].clientY - startY;
        sheet.style.transition = '';
        if(dragging && dy > 80) {
          sheet.style.transform = '';
          APP.closeModal(modalId);
        } else {
          sheet.style.transform = '';
        }
        dragging = false;
      }, {passive: true});
    });
  },

  switchSx(sub) {
    this.subSx = sub;
    this._clearStore();
    document.querySelectorAll('#sub-sx .sub-tab').forEach(b => b.classList.toggle('active', b.dataset.sub===sub));
    document.querySelectorAll('#pg-surgery .sub-page').forEach(p => p.style.display='none');
    if(sub==='stats') {
      document.getElementById('pg-stats').style.display = 'flex';
      document.getElementById('fab').style.display = 'none';
      this.loadStats();
    } else {
      document.getElementById(sub==='sxList'?'pg-sx-list':'pg-track').style.display = 'flex';
      document.getElementById('fab').style.display = 'flex';
      if(sub==='sxList') this.loadSurgery();
      else this.loadTrack();
    }
  },

  fabClick() {
    if(this.tab==='surgery') {
      if(this.subSx==='sxList') {
        // 手術紀錄：顯示選單（掃描 or 手動）
        this.toggleFabMenu();
      } else {
        this.openModal('modal-track');
      }
    } else if(this.tab==='material') {
      if(this.subMat==='matRec') this.openModal('modal-mat');
      else if(this.subMat==='codeRec') this.openModal('modal-code');
    }
  },

  toggleFabMenu() {
    const menu = document.getElementById('fab-menu');
    const overlay = document.getElementById('fab-overlay');
    const isOpen = menu.style.display === 'block';
    menu.style.display = isOpen ? 'none' : 'block';
    overlay.style.display = isOpen ? 'none' : 'block';
  },

  closeFabMenu() {
    document.getElementById('fab-menu').style.display = 'none';
    document.getElementById('fab-overlay').style.display = 'none';
  },

  openManualInput() {
    this.openModal('modal-op');
  },

  openICD() {
    const base = '/icd/?p=1';
    window.location.href = AUTH.ok ? base + '#08260000' : base;
  },

  openScan() {
    this.closeFabMenu();
    document.getElementById('scan-file-input').click();
  },

  async onScanFiles(input) {
    const files = Array.from(input.files);
    if(!files.length) return;
    input.value = ''; // reset

    // 顯示掃描 modal
    document.getElementById('scan-results').innerHTML = '';
    document.getElementById('scan-status').textContent = `處理中，請稍候...`;
    document.getElementById('modal-scan').classList.add('open');

    try {
      // 轉 base64，並壓縮至 1MB 以內
      const toBase64 = file => new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          URL.revokeObjectURL(url);
          const canvas = document.createElement('canvas');
          // 最大邊長 1600px
          const MAX = 1600;
          let w = img.width, h = img.height;
          if(w > MAX || h > MAX) {
            if(w > h) { h = Math.round(h * MAX / w); w = MAX; }
            else { w = Math.round(w * MAX / h); h = MAX; }
          }
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          // 壓縮品質 0.8
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.onerror = reject;
        img.src = url;
      });
      const [images, catalog, preloadedCodes] = await Promise.all([
        Promise.all(files.map(toBase64)),
        SHEETS.loadMatProducts(),
        SHEETS.loadOpCodes(),
      ]);
      console.log('[scan] images:', images.length, images.map(i => Math.round(i.length/1024)+'KB'));

      // 送後端解析（附上 OP分類 名稱清單供手術名稱辨識）
      const products = catalog.filter(c => c.brand && c.product && (!c.hospital || c.hospital === '中正'));
      const abbrevList = products.filter(c => c.abbrev).map(c => `${c.abbrev}=${c.brand} ${c.product}`);
      const brandProducts = Object.create(null);
      products.forEach(c => {
        if (!brandProducts[c.brand]) brandProducts[c.brand] = [];
        if (!brandProducts[c.brand].includes(c.product)) brandProducts[c.brand].push(c.product);
      });
      // OP分類 by type，供 AI 依代碼類別篩選手術名稱
      const opCatsByType = {};
      (SHEETS.opCats||[]).forEach(c => {
        if (!c.type || !c.name) return;
        if (!opCatsByType[c.type]) opCatsByType[c.type] = [];
        opCatsByType[c.type].push(c.name);
      });
      // 代碼→類別 對照表，送給 AI 做查詢
      const codeTypes = {};
      preloadedCodes.forEach(c => { if(c.code && c.type) codeTypes[String(c.code).trim()] = c.type; });

      const [res] = await Promise.all([
        fetch('/api/parse-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ images, opCatsByType, codeTypes, abbrevList, brandProducts }),
        }),
      ]);
      console.log('[scan] response status:', res.status);
      const data = await res.json();
      if(!data.ok) throw new Error(data.error || '解析失敗');

      const patients = data.patients;
      for (const p of patients) {
        const noteParts = String(p.note || '').normalize('NFKC')
          .replace(/([\p{L}])[^\S\r\n]*\r?\n[^\S\r\n]*(?=\d+(?:\.\d+)?[^\S\r\n]*cc\b)/giu, '$1')
          .split(/[;；,，、\r\n]+/);
        const recognized = this._matchScanImplants(p.implants, products, '中正');
        const fromNote = this._matchScanImplants(noteParts, products, '中正');
        const merged = new Map(recognized.map(c => [JSON.stringify([c.brand, c.product]), c]));
        for (const c of fromNote) merged.set(JSON.stringify([c.brand, c.product]), c);
        p.implants = [...merged.values()].map(c => c.brand + ' ' + c.product + (c.qty > 1 ? ' ×' + c.qty : ''));
      }
      if(!patients.length) {
        document.getElementById('scan-status').textContent = '找不到黃色框資料，請確認圖片';
        return;
      }

      document.getElementById('scan-status').textContent = `找到 ${patients.length} 筆紀錄`;

      // 建立中正院區的代碼對照表（已在上方預載）
      const codeMap = {};
      preloadedCodes.filter(c => c.area === '中正').forEach(c => {
        codeMap[String(c.code).trim()] = c;
      });

      // 渲染結果
      let html = '';
      patients.forEach((p, idx) => {
        // 找到對應的代碼資料
        const matchedCodes = (p.codes || []).map(code => {
          const found = codeMap[code];
          return found
            ? { code, name: found.name, price: found.price, area: found.area, type: found.type || '', found: true }
            : { code, name: '', price: '', area: '', type: '', found: false };
        });

        // 取類型（第一個有 type 的代碼）
        const typeFromCode = matchedCodes.map(c => c.type).find(t => t) || '';

        // 用代碼術式名稱 token 比對 OP分類，精確度優於 Gemini 圖片辨識
        const codeTerms = matchedCodes.filter(c => c.found).map(c => c.name);
        p.opName = this._resolveOpName(codeTerms, p.opName || '');

        html += `<div class="scan-card" id="scan-card-${idx}">
          <div class="scan-card-hdr">
            <div>
              <span class="scan-name">${p.name || '（無姓名）'}</span>
              <span class="scan-mrn">${p.mrn ? ' · ' + p.mrn : ''}</span>
            </div>
            <span class="scan-date" title="點擊修改日期" onclick="APP.scanDateEdit(${idx},this)">${p.date}</span>
          </div>
          ${typeFromCode || p.opName || p.location ? `<div style="padding:0 14px 8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">${typeFromCode ? `<span style="font-size:.8rem;color:var(--muted)">類型</span><span class="badge badge-${typeFromCode}">${typeFromCode}</span>` : ''}${p.opName ? `<span style="font-size:.8rem;color:var(--muted)">手術</span><span style="font-size:.85rem;font-weight:600">${p.opName}</span>` : ''}${p.location ? `<span style="font-size:.8rem;color:var(--muted)">部位</span><span style="font-size:.85rem;font-weight:600">${p.location}</span>` : ''}</div>` : ''}`;

        if(p.note) {
          html += `<div class="scan-note">備註：${p.note}</div>`;
        }
        const recognized = this._matchScanImplants(p.implants, products, '中正');
        if(recognized.length) {
          const labels = recognized.map(c => this._esc(this._implantLabel(c, catalog) + (c.qty > 1 ? ' ×' + c.qty : '')));
          html += `<div class="scan-note" style="color:var(--accent)">骨材：${labels.join('、')}</div>`;
        }

        if(matchedCodes.length) {
          html += `<div class="scan-codes">`;
          matchedCodes.forEach(c => {
            if(c.found) {
              html += `<div class="scan-code-row">
                <span class="scan-code-num">${c.code}</span>
                <span class="scan-code-name">${c.name}</span>
                <span class="scan-code-price">${c.price ? '$'+Number(String(c.price).replace(/,/g,'')).toLocaleString() : ''}</span>
              </div>`;
            } else {
              html += `<div class="scan-code-row scan-code-notfound">
                <span class="scan-code-num">${c.code}</span>
                <span class="scan-code-name" style="color:var(--muted)">（代碼表中找不到）</span>
              </div>`;
            }
          });
          html += `</div>`;
        }

        // 操作按鈕
        html += `<div class="scan-actions">
          ${p.mrn && p.name ? `<button class="scan-btn-save" onclick="APP.scanConfirm(${idx})">✓ 新增</button>` : '<span class="scan-note">請編輯確認病歷號與姓名</span>'}
          <button class="scan-btn-edit" onclick="APP.scanAddCode(${idx})">＋代碼</button>
          <button class="scan-btn-edit" onclick="APP.scanEdit(${idx})">✏ 編輯</button>
          <button class="scan-btn-skip" onclick="APP.scanSkip(${idx})">略過</button>
        </div>
        </div>`;
      });

      document.getElementById('scan-results').innerHTML = html;

      // 儲存解析結果供後續操作
      this._scanPatients = patients.map(p => ({
        ...p,
        matchedCodes: (p.codes || []).map(code => {
          const found = codeMap[code];
          return found ? { code, name: found.name, price: found.price, area: found.area, type: found.type || '' } : null;
        }).filter(Boolean),
      }));

    } catch(e) {
      document.getElementById('scan-status').textContent = '❌ ' + e.message;
    }
  },

  _resolveOpName(codeNames, fallback) {
    const cats = (SHEETS.opCats || []).map(c => c.name);
    if (!cats.length) return fallback;
    const tok = s => s.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    for (const cn of codeNames) {
      const ct = new Set(tok(cn));
      let best = null, bestLen = 0;
      for (const cat of cats) {
        const catTok = tok(cat);
        // 所有 OP分類 token 都出現在代碼術式 token 中
        if (catTok.length && catTok.every(t => ct.has(t)) && catTok.length > bestLen) {
          bestLen = catTok.length;
          best = cat;
        }
      }
      if (best) return best;
    }
    return fallback;
  },

  scanDateEdit(idx, el) {
    const p = this._scanPatients?.[idx];
    if(!p) return;
    // convert YYYY/MM/DD → YYYY-MM-DD for input[type=date]
    const isoVal = (p.date || '').replace(/\//g, '-');
    const input = document.createElement('input');
    input.type = 'date';
    input.value = isoVal;
    input.style.cssText = 'font-size:.82rem;padding:2px 6px;border-radius:20px;border:1px solid var(--accent);background:var(--elevated);color:var(--txt);width:130px';
    el.replaceWith(input);
    input.focus();
    const commit = () => {
      const v = input.value; // YYYY-MM-DD or empty
      const display = v ? v.replace(/-/g, '/') : p.date;
      if(v) this._scanPatients[idx].date = display;
      const span = document.createElement('span');
      span.className = 'scan-date';
      span.title = '點擊修改日期';
      span.textContent = this._scanPatients[idx].date;
      span.onclick = () => APP.scanDateEdit(idx, span);
      input.replaceWith(span);
    };
    input.addEventListener('change', commit);
    input.addEventListener('blur', commit);
  },

  async scanConfirm(idx) {
    const p = this._scanPatients?.[idx];
    if(!p) return;
    if (!p.mrn || !p.name) {
      this.toast('請先編輯確認病歷號與姓名');
      return;
    }
    const card = document.getElementById(`scan-card-${idx}`);
    try {
      // 從代碼取類型（取第一個有 type 的代碼）
      const typeFromCode = (p.matchedCodes || []).map(c => c.type).find(t => t) || '';

      const products = await SHEETS.loadMatProducts();
      const boneSels = this._matchScanImplants(p.implants, products, '中正');
      const implant = this._formatScanImplants(boneSels, products);

      if(await this._checkDuplicate(p.name, p.date) && !confirm(`${p.date} 已有「${p.name}」的手術紀錄，確定仍要新增？`)) return;

      // 新增手術紀錄
      const codeStr = (p.matchedCodes||[]).map(c=>c.code).join(',');
      await SHEETS.addOp({
        date: p.date,
        area: '中正',
        mrn: p.mrn,
        clinicId: '',
        name: p.name,
        type: p.type || typeFromCode,
        opName: p.opName || '',
        location: p.location || '',
        implant,
        note: p.note,
        codes: codeStr,
      });
      this.queueCalendar(p.date);
      this._markAddedToday('sx', p.date+'|'+p.name);

      // 新增代碼紀錄（每個批價碼一筆）
      for(const c of (p.matchedCodes || [])) {
        await SHEETS.quickAddCode({ name: c.name, code: c.code, price: c.price, area: '中正', type: c.type||'', date: p.date, patient: p.name });
        this._markAddedToday('code', p.date+'|'+c.code);
      }

      for (const c of boneSels) {
        await SHEETS.addMatFromSurgery({
          date: p.date, brand: c.brand, product: c.product, price: c.price || '', qty: c.qty, patient: p.name
        });
        this._markAddedToday('mat', [p.date, c.brand, c.product, p.name].join('|'));
      }

      this.toast(`✅ ${p.name} 已新增`);
      card.style.opacity = '0.4';
      card.style.pointerEvents = 'none';
      card.querySelector('.scan-actions').innerHTML = '<span style="color:var(--green);font-size:.88rem">✓ 已新增</span>';
      this.loadSurgery();

    } catch(e) {
      this.toast('❌ ' + e.message);
    }
  },

  async scanAddCode(idx) {
    const p = this._scanPatients?.[idx];
    if(!p) return;
    const allCodes = await SHEETS.loadOpCodes();
    const filtered = allCodes.filter(c => c.area === '中正');
    this._showCodePicker(filtered, (c, half) => {
      if(!p.matchedCodes) p.matchedCodes = [];
      const key = c.code+(half?'*':'');
      if(p.matchedCodes.find(x=>x.code===key)) { this.toast('已存在'); return; }
      if(half) {
        const hp = Math.round(parseFloat(String(c.price).replace(/,/g,''))/2);
        p.matchedCodes.push({name:c.name+'*', code:key, price:hp, area:c.area, type:c.type||'', found:true});
        this.toast(`已加入 ${c.name}*（$${hp.toLocaleString()}）`);
      } else {
        p.matchedCodes.push({name:c.name, code:c.code, price:c.price, area:c.area, type:c.type||'', found:true});
        this.toast(`已加入 ${c.name}`);
      }
      const codeEl = document.querySelector(`#scan-card-${idx} .scan-codes`);
      if(codeEl) {
        codeEl.innerHTML = p.matchedCodes.map(mc=>
          `<span class="scan-code-chip">${mc.name} <span style="color:var(--muted)">${mc.code}</span> $${Number(mc.price||0).toLocaleString()}</span>`
        ).join('');
      }
    });
  },

  _showCodePicker(codes, onSelect) {
    const TYPE_ORDER = ['Joint','Sports','Trauma','Spine','Hand','Tumor','ROI'];
    const typeRank = t => { const i=TYPE_ORDER.indexOf(t||''); return i===-1?TYPE_ORDER.length:i; };
    const sorted = [...codes].sort((a,b)=>{
      const tr=typeRank(a.type)-typeRank(b.type);
      return tr!==0?tr:parseInt(a.code||0)-parseInt(b.code||0);
    });
    let html = '';
    sorted.forEach(c => {
      const cleanP = parseFloat(String(c.price||0).replace(/,/g,''))||0;
      const t = c.type||'';
      const si = APP._storeRow(c);
      html += `<div class="list-row" style="gap:0;position:relative">
        <span class="col-code" style="font-size:.85rem;color:var(--muted)">${c.code}</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.95rem;font-weight:500;padding:0 4px">${c.name}</span>
        <div style="display:flex;gap:16px;flex-shrink:0" onclick="event.stopPropagation()">
          <button class="add-center-btn" onclick="APP._codepickCb(${si},false)">＋</button>
          <button class="add-center-btn add-half-btn" onclick="APP._codepickCb(${si},true)">½</button>
        </div>
        ${t?`<span class="badge badge-${t}" style="font-size:.65rem;padding:1px 5px;flex-shrink:0;margin-left:4px">${t}</span>`:''}
        <span class="col-price" style="min-width:60px;text-align:right">${cleanP?'$'+cleanP.toLocaleString():''}</span>
      </div>`;
    });
    this._codepickCb = (si, half) => {
      const c = APP._getRow(si);
      if(c) { onSelect(c, half); APP.closeModal('modal-codepick'); }
    };
    document.getElementById('codepick-list').innerHTML = html;
    this.openModal('modal-codepick');
  },

  async openOpCodePicker() {
    const area = document.getElementById('s-area-val')?.value || '中正';
    const allCodes = await SHEETS.loadOpCodes();
    const filtered = allCodes.filter(c => c.area === area);
    this._showCodePicker(filtered, (c, half) => {
      if(!this._pendingOpCodes) this._pendingOpCodes = [];
      const key = c.code+(half?'*':'');
      if(this._pendingOpCodes.find(x=>x.code===key)) { this.toast('已存在'); return; }
      if(half) {
        const hp = Math.round(parseFloat(String(c.price).replace(/,/g,''))/2);
        this._pendingOpCodes.push({name:c.name+'*', code:key, price:hp, type:c.type||''});
      } else {
        this._pendingOpCodes.push({name:c.name, code:c.code, price:c.price, type:c.type||''});
      }
      this._renderPendingCodes('s-codes-chips', this._pendingOpCodes);
    });
  },

  async openEditOpCodePicker() {
    const area = document.getElementById('es-area-val')?.value || '中正';
    const allCodes = await SHEETS.loadOpCodes();
    const filtered = allCodes.filter(c => c.area === area);
    this._showCodePicker(filtered, (c, half) => {
      if(!this._editOpCodes) this._editOpCodes = [];
      const key = c.code+(half?'*':'');
      if(this._editOpCodes.find(x=>x.code===key)) { this.toast('已存在'); return; }
      if(half) {
        const hp = Math.round(parseFloat(String(c.price).replace(/,/g,''))/2);
        this._editOpCodes.push({name:c.name+'*', code:key, price:hp, type:c.type||''});
      } else {
        this._editOpCodes.push({name:c.name, code:c.code, price:c.price, type:c.type||''});
      }
      this._renderPendingCodes('es-codes-chips', this._editOpCodes);
    });
  },

  _renderPendingCodes(elId, codes) {
    const el = document.getElementById(elId);
    if(!el) return;
    el.innerHTML = (codes||[]).map((c,i)=>
      `<span class="chip on" style="font-size:.8rem;padding:2px 8px">${c.name} <span onclick="APP._removePendingCode('${elId}',${i})" style="margin-left:4px;cursor:pointer;opacity:.7">✕</span></span>`
    ).join('');
  },

  _removePendingCode(elId, idx) {
    if(elId==='s-codes-chips') { (this._pendingOpCodes||[]).splice(idx,1); this._renderPendingCodes(elId, this._pendingOpCodes); }
    else if(elId==='es-codes-chips') { (this._editOpCodes||[]).splice(idx,1); this._renderPendingCodes(elId, this._editOpCodes); }
  },

  scanEdit(idx) {
    const p = this._scanPatients?.[idx];
    if(!p) return;
    this._scanEditIdx = idx;
    this.closeModal('modal-scan');
    this.openModal('modal-op');
    setTimeout(() => {
      const dateISO = p.date.replace(/\//g, '-');
      document.getElementById('s-date').value = dateISO;
      document.getElementById('s-mrn').value = p.mrn || '';
      document.getElementById('s-name').value = p.name || '';
      document.getElementById('s-note').value = p.note || '';
      document.getElementById('s-area-val').value = '中正';
      document.querySelectorAll('#modal-op .chip.area').forEach(c => {
        c.classList.toggle('on', c.textContent.trim() === '中正');
      });
      // 預填類型
      const typeFromCode = p.type || (p.matchedCodes || []).map(c => c.type).find(t => t) || '';
      if(typeFromCode) {
        document.getElementById('s-type-val').value = typeFromCode;
        document.querySelectorAll('#modal-op .chip:not(.area)').forEach(c => {
          c.classList.toggle('on', c.textContent.trim() === typeFromCode);
        });
        this.updateOpDropdowns(typeFromCode);
        if(p.opName) document.getElementById('s-opname').value = p.opName;
        if(p.location) document.getElementById('s-location').value = p.location;
      }
      // 自動勾選骨材/生長因子（解析數量）
      if(p.implants && p.implants.length) {
        const map = this._getBoneMap('s-bone-wrap');
        const products = this._matchScanImplants(p.implants, SHEETS.matProds || [], '中正');
        products.forEach(c => map.set((c.type === '生長因子' ? '' : c.brand) + '|' + c.product, c.qty));
        // Refresh visible chip states
        document.querySelectorAll('#s-bone-wrap .bone-toggle').forEach(btn => {
          const key = (btn.dataset.brand||'') + '|' + (btn.dataset.product||'');
          const qty = map.get(key) || 0;
          btn.classList.toggle('on', qty > 0);
          let q = btn.querySelector('.bone-qty');
          if (qty > 0) {
            if (!q) { q = document.createElement('span'); q.className='bone-qty'; btn.appendChild(q); }
            q.textContent = qty > 1 ? '*'+qty : '';
          } else { q?.remove(); }
        });
        this._updateBoneVal('s-bone-wrap');
      }
      // Pre-populate recognized codes so they show in the edit modal
      this._pendingOpCodes = (p.matchedCodes || [])
        .map(c => ({ name: c.name, code: c.code, price: c.price, type: c.type || '' }));
      this._renderPendingCodes('s-codes-chips', this._pendingOpCodes);
    }, 50);
  },

  scanSkip(idx) {
    const card = document.getElementById(`scan-card-${idx}`);
    if(card) {
      card.style.opacity = '0.3';
      card.style.pointerEvents = 'none';
      card.querySelector('.scan-actions').innerHTML = '<span style="color:var(--muted);font-size:.88rem">已略過</span>';
    }
  },

  // ── Search (Home Record style modal) ──
  openSearch() {
    document.getElementById('modal-search').classList.add('open');
    setTimeout(() => document.getElementById('search-input').focus(), 100);
    document.getElementById('search-results').innerHTML = '<div class="load-msg" style="color:var(--muted)">輸入關鍵字搜尋</div>';
    document.getElementById('search-input').value = '';
  },
  closeSearch() {
    document.getElementById('modal-search').classList.remove('open');
  },
  _searchTimer: null,
  scheduleSearch(q) {
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => this.doSearch(q), 180);
  },
  async doSearch(q) {
    const el = document.getElementById('search-results');
    q = q.trim();
    if(!q) { el.innerHTML = '<div class="load-msg" style="color:var(--muted)">輸入關鍵字搜尋</div>'; return; }
    el.innerHTML = '<div class="load-msg">搜尋中...</div>';
    try {
      const kw = q.toLowerCase();
      const [ops, mats, codes, clinic, tracks] = await Promise.all([
        SHEETS.loadOpRecords(), SHEETS.loadMatRecords(), SHEETS.loadCodeRecords(),
        SHEETS.loadClinicRecords(), SHEETS.loadTrackRecords()
      ]);
      const opHits    = ops.filter(r => [r.date,r.name,r.mrn,r.type,r.opName,r.location,r.implant,r.note].some(v=>String(v||'').toLowerCase().includes(kw))).slice(0,30);
      const matHits   = mats.filter(r => [r.brand,r.product,r.date].some(v=>String(v||'').toLowerCase().includes(kw))).slice(0,30);
      const codeHits  = codes.filter(r => [r.name,r.code,r.area,r.date].some(v=>String(v||'').toLowerCase().includes(kw))).slice(0,30);
      const clinicHits = clinic.filter(r => [r.product,r.date].some(v=>String(v||'').toLowerCase().includes(kw))).slice(0,30);
      const trackHits = tracks.filter(r => [r.name,r.mrn,r.type,r.opName,r.location,r.date,r.area].some(v=>String(v||'').toLowerCase().includes(kw))).slice(0,30);

      if(!opHits.length && !matHits.length && !codeHits.length && !clinicHits.length && !trackHits.length) {
        el.innerHTML = `<div class="load-msg">找不到「${q}」</div>`; return;
      }
      // Store search hits for click-to-detail
      this._clearStore();
      let html = '';
      if(opHits.length) {
        html += `<div class="list-month-hdr" style="top:0">手術紀錄（${opHits.length}筆）</div>`;
        opHits.forEach(r => {
          const _si = APP._storeRow(r);
          html += `<div class="list-row" onclick="APP.openDetailS('sx',${_si},true)" style="cursor:pointer">
            <span class="dot-ph"></span>
            <span class="col-product">${r.name} <span style="color:var(--muted);font-size:.82rem">· ${r.opName||''}</span></span>
            <span class="col-price">${r.date.substring(5)||''}</span>
          </div>`;
        });
      }
      if(trackHits.length) {
        html += `<div class="list-month-hdr" style="top:0">追蹤（${trackHits.length}筆）</div>`;
        trackHits.forEach(r => {
          const _si = APP._storeRow(r);
          html += `<div class="list-row" onclick="APP.openDetailS('track',${_si},true)" style="cursor:pointer">
            <span class="dot-ph"></span>
            <span class="col-product">${r.name} <span style="color:var(--muted);font-size:.82rem">· ${r.opName||''}</span></span>
            <span class="col-price" style="color:var(--txt2)">${r.date.substring(0,7)||''}</span>
          </div>`;
        });
      }
      if(matHits.length) {
        html += `<div class="list-month-hdr" style="top:0">醫材記錄（${matHits.length}筆）</div>`;
        matHits.forEach(r => {
          const _si = APP._storeRow(r);
          const p = parseFloat(String(r.price||0).replace(/,/g,''))||0;
          html += `<div class="list-row" onclick="APP.openDetailS('mat',${_si},true)" style="cursor:pointer">
            <span class="col-brand">${r.brand}</span>
            <span class="col-product">${r.product}</span>
            <span class="col-price">${p?'$'+p.toLocaleString():''}</span>
          </div>`;
        });
      }
      if(codeHits.length) {
        html += `<div class="list-month-hdr" style="top:0">代碼紀錄（${codeHits.length}筆）</div>`;
        codeHits.forEach(r => {
          const _si = APP._storeRow(r);
          const p = parseFloat(String(r.price||0).replace(/,/g,''))||0;
          html += `<div class="list-row" onclick="APP.openDetailS('coderec',${_si},true)" style="cursor:pointer">
            <span class="col-product">${r.name}</span>
            <span class="col-code">${r.code}</span>
            <span class="col-price">${p?'$'+p.toLocaleString():''}</span>
          </div>`;
        });
      }
      if(clinicHits.length) {
        html += `<div class="list-month-hdr" style="top:0">門診記錄（${clinicHits.length}筆）</div>`;
        clinicHits.forEach(r => {
          const _si = APP._storeRow(r);
          const p = parseFloat(String(r.price||0).replace(/,/g,''))||0;
          html += `<div class="list-row" onclick="APP.openDetailS('clinic',${_si},true)" style="cursor:pointer">
            <span class="col-product">${r.product}</span>
            <span class="col-qty">${r.qty}</span>
            <span class="col-price">${p?'$'+p.toLocaleString():''}</span>
          </div>`;
        });
      }
      el.innerHTML = html;
    } catch(e) { el.innerHTML = '<div class="load-msg">搜尋失敗: '+e.message+'</div>'; }
  },

  // ── Refresh ──
  refresh() {
    const cacheMap = { sxList:'op', track:'track', stats:['op','matProd'], matRec:'matRec2', selfPay:'matProd', opCode:'opCode', codeRec:'codeRec2', estimate:'estimate', clinic:'clinic2' };
    const key = this.tab==='surgery' ? this.subSx : this.tab==='material' ? this.subMat : this.tab;
    const cacheKey = cacheMap[key];
    if(Array.isArray(cacheKey)) cacheKey.forEach(k=>localStorage.removeItem('ortho_'+k));
    else if(cacheKey) localStorage.removeItem('ortho_'+cacheKey);
    SHEETS.loadCategories().catch(()=>{});
    if(this.tab==='surgery') this.switchSx(this.subSx);
    else if(this.tab==='material') this.switchMat(this.subMat);
    else this.loadClinic();
  },



  // ── Surgery ──
  async loadSurgery() {
    this._clearStore();
    const el = document.getElementById('sx-list-body');
    el.innerHTML = this.loading();
    try {
      let recs = await SHEETS.loadOpRecords();
      const sorted = [...recs].sort((a,b) => {
        const ma=this.getMonth(a.date), mb=this.getMonth(b.date);
        if(ma!==mb) return mb.localeCompare(ma);
        const aZ=a.area==='中正'?0:a.area==='右昌'?1:2;
        const bZ=b.area==='中正'?0:b.area==='右昌'?1:2;
        if(aZ!==bZ) return aZ-bZ;
        const dd=this.dateNum(b.date)-this.dateNum(a.date);
        if(dd!==0) return dd;
        return b._row - a._row;
      });
      if(!sorted.length) { el.innerHTML = `<tr><td colspan="8">${this.empty()}</td></tr>`; return; }
      const monthGroups = {};
      sorted.forEach(r => { const m=this.getMonth(r.date); (monthGroups[m]=monthGroups[m]||[]).push(r); });
      const nameCount = {};
      sorted.forEach(r => { if(r.name) nameCount[r.name] = (nameCount[r.name]||0) + 1; });
      let rows = '', lastM = '';
      sorted.forEach(r => {
        const m = this.getMonth(r.date);
        if(m!==lastM) {
          lastM=m;
          const ms=monthGroups[m]||[];
          const zh=ms.filter(x=>x.area==='中正').length, yc=ms.filter(x=>x.area==='右昌').length;
          rows += `<tr class="sx-month-row"><td colspan="7">${m} <span class="month-badge">${ms.length}（${zh}/${yc}）</span></td></tr>`;
        }
        const p=r.date.split('/');
        const day=p.length>=3?p[1].padStart(2,'0')+'/'+p[2].padStart(2,'0'):r.date.substring(5);
        const _si=APP._storeRow(r);
        const isYC = r.area==='右昌';
        const missingData = !r.name || !r.mrn;
        const isNew = this._isAddedToday('sx', r.date+'|'+r.name);
        const prefix = missingData ? '<span style="color:var(--red);font-weight:700">*</span>' : (isYC ? '<span style="color:var(--muted)">．</span>' : '');
        const dotHtml = isNew ? '<span class="new-dot" style="display:inline-block;vertical-align:middle;margin-right:3px"></span>' : '';
        const nameHtml = (nameCount[r.name]||0) > 1
          ? `<span class="name-link" onclick="event.stopPropagation();APP.openPatientHistory('${(r.name||'').replace(/'/g,"\\'")}')">${r.name}</span>`
          : (r.name||'');
        rows += `<tr class="sx-data-row${isNew?' row-new':''}" onclick="APP.openDetailS('sx',${_si})">
          <td class="sx-date">${day}</td>
          <td class="sx-name">${dotHtml}${prefix}${nameHtml}</td>
          <td><span class="badge badge-${r.type}">${r.type||'-'}</span></td>
          <td class="sx-opname">${r.opName}</td>
          <td class="sx-loc" title="${r.location}">${r.location}</td>
          <td class="sx-implant">${r.implant}</td>
          <td class="sx-note">${r.note}</td>
        </tr>`;
      });
      el.innerHTML = rows;
    } catch(e) { el.innerHTML = `<tr><td colspan="8">${this.err(e)}</td></tr>`; }
  },

  // ── Track ──
  async loadTrack() {
    this._clearStore();
    const el = document.getElementById('track-list-body');
    el.innerHTML = this.loading();
    try {
      let recs = await SHEETS.loadTrackRecords();
      if(!recs.length) { el.innerHTML = `<tr><td colspan="8">${this.empty()}</td></tr>`; return; }

      const areaOrder = ["中正","右昌","診所"];
      const groups = {};
      recs.forEach(r => { const a = r.area||"其他"; (groups[a]=groups[a]||[]).push(r); });

      // 每組內按日期降序（最新在上）—— 用數字比較避免補零不一致問題
      const toNum = d => {
        const p = d.split('/');
        return parseInt(p[0]||0)*10000 + parseInt(p[1]||0)*100 + parseInt(p[2]||0);
      };
      Object.keys(groups).forEach(a => {
        groups[a].sort((x, y) => toNum(y.date) - toNum(x.date));
      });

      // 院區排序：中正 → 右昌 → 診所 → 其他
      const sortedAreas = Object.keys(groups).sort((a, b) => {
        const ai = areaOrder.indexOf(a), bi = areaOrder.indexOf(b);
        return (ai<0?99:ai) - (bi<0?99:bi);
      });

      const trackNameCount = {};
      recs.forEach(r => { if(r.name) trackNameCount[r.name] = (trackNameCount[r.name]||0) + 1; });
      let rows = "";
      sortedAreas.forEach(area => {
        rows += `<tr class="sx-month-row"><td colspan="8">${area} <span class="month-badge">${groups[area].length}</span></td></tr>`;
        groups[area].forEach(r => {
          const _si = APP._storeRow(r);
          const trackNameHtml = (trackNameCount[r.name]||0) > 1
            ? `<span class="name-link" onclick="event.stopPropagation();APP.openPatientHistory('${(r.name||'').replace(/'/g,"\\'")}')">${r.name}</span>`
            : (r.name||'');
          rows += `<tr class="sx-data-row" onclick="APP.openDetailS('track',${_si})">
            <td class="sx-date" style="font-size:.82rem">${r.date}</td>
            <td class="sx-name">${trackNameHtml}</td>
            <td><span class="badge badge-${r.type}">${r.type||"-"}</span></td>
            <td class="sx-opname">${r.opName}</td>
            <td class="sx-loc" title="${r.location}">${r.location}</td>
            <td class="sx-implant">${r.implant}</td>
            <td class="sx-note">${r.note}</td>
          </tr>`;
        });
      });
      el.innerHTML = rows;
    } catch(e) { el.innerHTML = `<tr><td colspan="8">${this.err(e)}</td></tr>`; }
  },

  // ── Statistics ──
  _statsMonth: null,
  _initStatsMonth() {
    const n = new Date();
    this._statsMonth = `${n.getFullYear()}/${String(n.getMonth()+1).padStart(2,'0')}`;
  },
  statsNavMonth(delta) {
    if(!this._statsMonth) this._initStatsMonth();
    const [y, m] = this._statsMonth.split('/').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    this._statsMonth = `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}`;
    this._renderStats();
  },
  async loadStats() {
    if(!this._statsMonth) this._initStatsMonth();
    document.getElementById('stats-month-label').textContent = this._statsMonth;
    await this._renderStats();
  },
  async _renderStats() {
    const body = document.getElementById('stats-body');
    body.innerHTML = this.loading();
    document.getElementById('stats-month-label').textContent = this._statsMonth;

    const KEY_SX = [
      { cat:'人工關節', label:'TKA',  re:/TKA/i  },
      { cat:'',         label:'THA',  re:/THA/i  },
      { cat:'',         label:'RTSA', re:/RTSA/i },
      { cat:'關節鏡',   label:'RCT',  re:/RCT(?!\s*open)/i },
      { cat:'',         label:'SLAP', re:/SLAP/i },
      { cat:'',         label:'knee scope', re:/\bknee\s+scope\b/i },
      { cat:'',         label:'ACLR', re:/ACLR/i },
    ];
    const TYPE_COLOR = { Sports:'#9a7a00', Trauma:'#0369a1', Joint:'#c45a10', Spine:'#15803d', Hand:'#7e22ce', Tumor:'#b91c1c', ROI:'#475569' };

    try {
      localStorage.removeItem('ortho_matProd');
      localStorage.removeItem('ortho_op');
      await SHEETS.loadCategories();
      const allOps = await SHEETS.loadOpRecords();
      const STATS_START = '2025/08';
      const ops = allOps.filter(r => r.date && r.date >= STATS_START);
      const month = this._statsMonth;
      const mOps = ops.filter(r => r.date && r.date.startsWith(month));

      // 總覽
      const zh = mOps.filter(r => r.area==='中正').length;
      const yc = mOps.filter(r => r.area==='右昌').length;
      const other = mOps.length - zh - yc;

      // 類型分布
      const typeMap = {};
      mOps.forEach(r => { if(r.type) typeMap[r.type]=(typeMap[r.type]||0)+1; });
      const types = Object.entries(typeMap).sort((a,b)=>b[1]-a[1]);
      const maxT = types[0]?.[1] || 1;

      // 指標性手術
      const year = this._statsMonth.substring(0, 4);
      const yOps = ops.filter(r => r.date && r.date.startsWith(year));
      const keyCounts = KEY_SX.map(k => {
        const matched = ops.filter(r => k.re.test(r.opName||''));
        return {
          ...k,
          month: mOps.filter(r => k.re.test(r.opName||'')).length,
          yr:    yOps.filter(r => k.re.test(r.opName||'')).length,
          total: matched.length,
          recs:  matched,
        };
      });

      // 骨材 + 生長因子（從 implant 解析）
      const boneMap = {}, gfMap = {};
      const gfList = SHEETS.growthFactors || [];
      const bCats = SHEETS.boneCats || [];
      const allProds = SHEETS.matProds || [];
      const gfAlias = {};
      allProds.filter(p => p.type === '生長因子' && p.surgRecord).forEach(p => { gfAlias[p.surgRecord] = p.product; });
      const gfNames = new Set([...gfList, ...Object.keys(gfAlias)]);
      mOps.forEach(r => {
        if(!r.implant) return;
        this._parseImplantToSelections(r.implant, bCats).forEach(s => {
          if(!s.product) return;
          const isGf = gfNames.has(s.product);
          const displayName = isGf ? (gfAlias[s.product] || s.product) : s.product;
          const target = isGf ? gfMap : boneMap;
          target[displayName] = (target[displayName]||0) + (s.qty||1);
        });
      });
      const bones = Object.entries(boneMap).sort((a,b)=>b[1]-a[1]);
      const gfs   = Object.entries(gfMap).sort((a,b)=>b[1]-a[1]);

      // ── Render ──
      const parts = [];

      // Card 1: 總覽
      const areaText = [zh?`中正 ${zh}`:'', yc?`右昌 ${yc}`:'', other?`其他 ${other}`:''].filter(Boolean).join(' ／ ');
      parts.push(`<div class="stats-card">
        <div class="stats-card-title">本月手術</div>
        <div class="stats-hero">${mOps.length}<span style="font-size:1rem;font-weight:500;color:var(--muted)"> 台</span></div>
        <div class="stats-sub">${areaText||'—'}</div>
      </div>`);

      // Card 2: 類型分布
      if(types.length) {
        const mTotal = mOps.length || 1;
        let typeHtml = types.map(([type, cnt]) => {
          const color = TYPE_COLOR[type] || 'var(--accent)';
          const pct = Math.round(cnt/maxT*100);
          const pctLabel = Math.round(cnt/mTotal*100);
          return `<div class="stats-type-row">
            <span class="badge badge-${type}" style="min-width:62px;text-align:center">${type}</span>
            <div class="stats-bar-bg"><div class="stats-bar" style="width:${pct}%;background:${color}"></div></div>
            <span class="stats-type-n">${cnt} <span style="color:var(--muted);font-size:.8em">${pctLabel}%</span></span>
          </div>`;
        }).join('');
        parts.push(`<div class="stats-card"><div class="stats-card-title">類型分布</div>${typeHtml}</div>`);
      }

      // Card: 近12個月趨勢 (Feature 6)
      const months12 = [];
      const [sy, sm] = this._statsMonth.split('/').map(Number);
      for (let i = 11; i >= 0; i--) {
        const td = new Date(sy, sm - 1 - i, 1);
        months12.push(`${td.getFullYear()}/${String(td.getMonth()+1).padStart(2,'0')}`);
      }
      const monthCountMap = {};
      ops.forEach(r => { if(r.date) { const k=r.date.substring(0,7); monthCountMap[k]=(monthCountMap[k]||0)+1; } });
      const monthlyCounts = months12.map(m => ({
        label: m.substring(5),
        count: monthCountMap[m] || 0,
        isCur: m === this._statsMonth,
      }));
      const maxCnt = Math.max(...monthlyCounts.map(x => x.count), 1);
      const barW = 18, barGap = 6, chartH = 60;
      const trendBars = monthlyCounts.map((mc, i) => {
        const bh = Math.max(Math.round(mc.count / maxCnt * chartH), mc.count > 0 ? 2 : 0);
        const bx = i * (barW + barGap), by = chartH - bh;
        const clr = mc.isCur ? 'var(--accent)' : '#94a3b8';
        return `<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="2" fill="${clr}"/>
<text x="${bx+barW/2}" y="${chartH+13}" text-anchor="middle" font-size="9" fill="var(--txt2)">${mc.label}</text>${mc.count>0?`<text x="${bx+barW/2}" y="${by-3}" text-anchor="middle" font-size="9" fill="var(--txt2)">${mc.count}</text>`:''}`;
      }).join('');
      const svgW = (barW+barGap)*12 - barGap;
      parts.push(`<div class="stats-card"><div class="stats-card-title">近12個月趨勢</div>
        <svg viewBox="0 0 ${svgW} ${chartH+18}" width="100%" style="overflow:visible;display:block">${trendBars}</svg>
      </div>`);

      // Card: 常見手術名稱 Top 5 (Feature 7)
      const opNameMap = {};
      mOps.forEach(r => { if(r.opName) opNameMap[r.opName] = (opNameMap[r.opName]||0)+1; });
      const topOps = Object.entries(opNameMap).sort((a,b)=>b[1]-a[1]).slice(0,5);
      if(topOps.length) {
        const topHtml = topOps.map(([n,q])=>`<div class="stats-item-row"><span class="stats-item-name">${n}</span><span class="stats-item-qty">${q}</span></div>`).join('');
        parts.push(`<div class="stats-card"><div class="stats-card-title">常見手術名稱 Top 5</div>${topHtml}</div>`);
      }

      // 指標性手術 HTML（移至累積總量後面）
      this._keyCountsStore = keyCounts;
      let keyRows = '', lastCat = '';
      keyCounts.forEach((k, idx) => {
        if(k.cat && k.cat !== lastCat) {
          keyRows += `<tr><td class="stats-key-cat" colspan="4">${k.cat}</td></tr>`;
          lastCat = k.cat;
        }
        const mColor = k.month > 0 ? 'color:var(--accent)' : 'color:var(--muted)';
        keyRows += `<tr style="cursor:pointer" onclick="APP.showKeyRecs(${idx})">
          <td>${k.label}</td>
          <td style="${mColor}">${k.month}</td>
          <td style="color:var(--txt2)">${k.yr}</td>
          <td style="color:var(--txt2)">${k.total}</td>
        </tr>`;
      });
      const keyCard = `<div class="stats-card">
        <div class="stats-card-title">指標性手術</div>
        <table class="stats-key-table">
          <thead><tr><th></th><th>本月</th><th>${year}</th><th>所有</th></tr></thead>
          <tbody>${keyRows}</tbody>
        </table>
      </div>`;

      // Card 4: 骨材
      if(bones.length) {
        const bHtml = bones.map(([n,q])=>`<div class="stats-item-row"><span class="stats-item-name">${n}</span><span class="stats-item-qty">${q}</span></div>`).join('');
        parts.push(`<div class="stats-card"><div class="stats-card-title">骨材用量（本月）</div>${bHtml}</div>`);
      }

      // Card 5: 生長因子
      if(gfs.length) {
        const gHtml = gfs.map(([n,q])=>`<div class="stats-item-row"><span class="stats-item-name">${n}</span><span class="stats-item-qty">${q}</span></div>`).join('');
        parts.push(`<div class="stats-card"><div class="stats-card-title">生長因子（本月）</div>${gHtml}</div>`);
      }

      // 累積總量（114/8起）
      const allTypeMap = {};
      ops.forEach(r => { if(r.type) allTypeMap[r.type]=(allTypeMap[r.type]||0)+1; });
      const allTypes = Object.entries(allTypeMap).sort((a,b)=>b[1]-a[1]);
      const allZh = ops.filter(r=>r.area==='中正').length, allYc = ops.filter(r=>r.area==='右昌').length, allOther = ops.length-allZh-allYc;
      const allAreaText = [allZh?`中正 ${allZh}`:'', allYc?`右昌 ${allYc}`:'', allOther?`其他 ${allOther}`:''].filter(Boolean).join(' ／ ');
      const allTotal = ops.length || 1;
      const allTypeHtml = allTypes.map(([t,n])=>`<div class="stats-type-row">
        <span class="badge badge-${t}" style="min-width:62px;text-align:center">${t}</span>
        <span class="stats-type-n" style="margin-left:auto">${n} <span style="color:var(--muted);font-size:.8em">${Math.round(n/allTotal*100)}%</span></span>
      </div>`).join('');
      parts.push(keyCard);
      parts.push(`<div class="stats-card">
        <div class="stats-card-title">累積總量（114/8 起）</div>
        <div class="stats-hero">${ops.length}<span style="font-size:1rem;font-weight:500;color:var(--muted)"> 台</span></div>
        <div class="stats-sub" style="margin-bottom:10px">${allAreaText||'—'}</div>
        ${allTypeHtml}
      </div>`);
      body.innerHTML = parts.join('') || `<div style="color:var(--muted);padding:32px 0;text-align:center">本月無手術紀錄</div>`;
    } catch(e) { body.innerHTML = this.err(e); }
  },

  showKeyRecs(idx) {
    const k = this._keyCountsStore && this._keyCountsStore[idx];
    if (!k) return;
    const recs = (k.recs || []).slice().sort((a,b) => (b.date||'').localeCompare(a.date||''));
    let rows = recs.map(r => {
      const si = this._storeRow(r);
      return `<div class="list-row" style="cursor:pointer" onclick="APP._closeKeyRecs();APP.openDetailS('sx',${si})">
        <span style="min-width:72px;font-size:.82rem;color:var(--muted);flex-shrink:0">${r.date||''}</span>
        <span style="flex:1;min-width:0">${r.name||''}</span>
        <span style="font-size:.82rem;color:var(--txt2);flex-shrink:0">${r.opName||''}</span>
      </div>`;
    }).join('');
    if (!rows) rows = `<div style="color:var(--muted);padding:16px 0;text-align:center">無紀錄</div>`;
    const overlay = document.createElement('div');
    overlay.id = 'key-recs-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:flex-end;justify-content:center';
    overlay.innerHTML = `<div style="background:var(--card-bg,var(--bg));border-radius:18px 18px 0 0;width:100%;max-width:520px;max-height:70vh;display:flex;flex-direction:column;padding-bottom:env(safe-area-inset-bottom,0px)">
      <div style="display:flex;align-items:center;padding:16px 18px 10px;border-bottom:1px solid var(--border,#e0e0e0)">
        <span style="font-weight:600;font-size:1rem;flex:1">${k.label} 手術紀錄</span>
        <button onclick="APP._closeKeyRecs()" style="background:none;border:none;font-size:1.3rem;cursor:pointer;color:var(--muted);padding:0 4px">✕</button>
      </div>
      <div style="overflow-y:auto;padding:8px 0">${rows}</div>
    </div>`;
    overlay.addEventListener('click', e => { if (e.target === overlay) this._closeKeyRecs(); });
    document.body.appendChild(overlay);
  },

  _closeKeyRecs() {
    const el = document.getElementById('key-recs-overlay');
    if (el) el.remove();
  },

  // ── Material Records ──
  async loadMatRec(keepScroll) {
    const scroller = document.querySelector('#pg-mat-rec .list-content');
    const savedY = keepScroll ? scroller?.scrollTop : 0;
    this._clearStore();
    const el = document.getElementById('mat-rec-list');
    el.innerHTML = this.loading();
    try {
      let recs = await SHEETS.loadMatRecords();
      if(!recs.length) { el.innerHTML = this.empty(); return; }
      const isManualToday = r => this._isAddedToday('mat', r.date+'|'+r.brand+'|'+r.product+'|'+r.patient)
                              || (r.patient === '門診' && r.date === this.today());
      let html = '';
      let detailCtr = 0;
      this.groupByMonth(recs).forEach(([m, rows]) => {
        const monthTotal = rows.reduce((s,r)=>s+(parseFloat(String(r.price).replace(/,/g,''))||0)*(parseInt(r.qty)||1),0);
        html += `<div class="list-month-hdr">${m} <span class="month-badge">$${monthTotal.toLocaleString()}</span></div>`;

        // Sub-group by brand+product
        const groups = {};
        rows.forEach(r => {
          const key = r.brand+'|'+r.product;
          if (!groups[key]) groups[key] = { brand:r.brand, product:r.product, price:r.price, rows:[] };
          groups[key].rows.push(r);
        });

        Object.values(groups).sort((a,b) => this.sortBrands(a.brand,b.brand)).forEach(g => {
          const totalQty = g.rows.reduce((s,r)=>s+(parseInt(r.qty)||1),0);
          const cleanP = parseFloat(String(g.price||0).replace(/,/g,''))||0;
          const allDone = g.rows.length > 0 && g.rows.every(r=>!r.done?.trim());
          const hasNewManual = g.rows.some(isManualToday);
          const detailId = 'mat-det-' + (detailCtr++);
          const em = encodeURIComponent(m), eb = encodeURIComponent(g.brand), ep = encodeURIComponent(g.product);
          const totalVal = cleanP * totalQty;
          const subLine = (totalQty > 1 && cleanP) ? `<span class="mat-agg-sub">*${totalQty}=$${totalVal.toLocaleString()}</span>` : '';
          html += `<div class="list-row" onclick="APP.toggleMatDetail('${detailId}')">
            <span class="${hasNewManual?'new-dot':'dot-ph'}"></span>
            <span class="col-brand">${g.brand}</span>
            <span class="col-product mat-agg-product">${g.product}${subLine}</span>
            <span class="col-qty">${totalQty}</span>
            <span class="col-price">${cleanP?'$'+cleanP.toLocaleString():''}</span>
            ${allDone?'<span class="done-ph"></span>':`<button class="done-btn" onclick="event.stopPropagation();APP.markDoneGroup('${em}','${eb}','${ep}')" title="標記全部完成">☑</button>`}
          </div>`;
          // Detail rows (hidden by default)
          html += `<div id="${detailId}" class="mat-detail-list" style="display:none">`;
          g.rows.forEach(r => {
            const _si = APP._storeRow(r);
            const isDone = !r.done?.trim();
            const isNewRow = isManualToday(r);
            const isManual = r.patient==='門診' || r.patient==='';
            const clickAttr = isManual ? ` onclick="APP.openDetailS('mat',${_si})" style="cursor:pointer"` : '';
            html += `<div class="mat-detail-row${isDone?' done-row':''}"${clickAttr}>
              <span class="${isNewRow?'new-dot':'dot-ph'}"></span>
              <span class="detail-date">${/^\d{4}\/\d{2}\/\d{2}/.test(r.date) ? r.date.slice(5) : r.date}</span>
              <span class="detail-patient">${r.patient||''}<span class="detail-qty"> *${r.qty||1}</span></span>
              ${isDone?'<span class="detail-done">✓</span>':''}
            </div>`;
          });
          html += `</div>`;
        });
      });
      el.innerHTML = html;
      if (savedY && scroller) scroller.scrollTop = savedY;
    } catch(e) { el.innerHTML = this.err(e); }
  },

  toggleMatDetail(detailId) {
    const el = document.getElementById(detailId);
    if (el) el.style.display = el.style.display === 'none' ? '' : 'none';
  },

  async markDoneGroup(em, eb, ep) {
    const month = decodeURIComponent(em), brand = decodeURIComponent(eb), product = decodeURIComponent(ep);
    try {
      const rows = await SHEETS.setDoneForMonth(month, brand, product);
      this.toastUndo('✅ 已標記完成', async () => { await SHEETS.setUndoneRows(rows); this.loadMatRec(true); });
      this.loadMatRec(true);
    } catch(e) { this.toast('❌ '+e.message); }
  },

  // ── Self-pay ──
  async loadSelfPay() {
    this._clearStore();
    const el = document.getElementById('selfpay-list');
    el.innerHTML = this.loading();
    try {
      let items = await SHEETS.loadMatProducts();
      if(!items.length) { el.innerHTML = this.empty(); return; }

      // 分成中正（含空白）和右昌兩組
      const mainItems = items.filter(r => (r.hospital||'') !== '右昌');
      const ycItems   = items.filter(r => (r.hospital||'') === '右昌');

      const renderGroup = (list) => {
        const groups = {};
        list.forEach(r => { (groups[r.brand]=groups[r.brand]||[]).push(r); });
        let html = '';
        Object.entries(groups).sort((a,b)=>{
          if(a[0]==='小施') return -1; if(b[0]==='小施') return 1;
          return this.sortBrands(a[0],b[0]);
        }).forEach(([brand,rows]) => {
          html += `<div class="list-group-hdr">${brand}</div>`;
          rows.forEach(r => {
            const cleanP = String(r.price||'').replace(/,/g,'').trim();
            const _si = APP._storeRow(r);
            html += `<div class="list-row" style="gap:0;position:relative" onclick="APP.openDetailS('selfpay',${_si})">
              <span class="col-brand">${r.brand}</span>
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:1rem;font-weight:500;padding:0 4px">${r.product}</span>
              <button class="add-center-btn" onclick="event.stopPropagation();APP.qAddMat('${r.brand.replace(/'/g,"\\'")}','${r.product.replace(/'/g,"\\'")}','${cleanP}')" title="新增到骨材記錄" style="position:absolute;left:50%;transform:translateX(-50%);flex-shrink:0">＋</button>
              <span class="col-price">${cleanP?'$'+Number(cleanP).toLocaleString():'-'}</span>
              <span class="col-hosp">${r.hospital||''}</span>
            </div>`;
          });
        });
        return html;
      };

      let html = renderGroup(mainItems);
      if(ycItems.length) {
        html += `<div class="list-month-hdr" style="top:var(--col-hdr-h);background:var(--acc-lt);color:var(--accent);border-left:3px solid var(--accent)">右昌</div>`;
        html += renderGroup(ycItems);
      }
      el.innerHTML = html;
    } catch(e) { el.innerHTML = this.err(e); }
  },

  // ── OP Code ──
  async loadOpCode() {
    this._clearStore();
    const el = document.getElementById('opcode-list');
    el.innerHTML = this.loading();
    try {
      const TYPE_ORDER = ['Joint','Sports','Trauma','Spine','Hand','Tumor','ROI'];
      const typeRank = t => { const i=TYPE_ORDER.indexOf(t||''); return i===-1?TYPE_ORDER.length:i; };
      let items = await SHEETS.loadOpCodes();
      if(!items.length) { el.innerHTML = this.empty(); return; }
      const areaOrder = ['中正','右昌'];
      const groups = {};
      items.forEach(r => { const a=r.area||'通用'; (groups[a]=groups[a]||[]).push(r); });
      const sortedAreas = Object.keys(groups).sort((a,b)=>{
        const ai=areaOrder.indexOf(a), bi=areaOrder.indexOf(b);
        if(ai>=0&&bi>=0) return ai-bi;
        if(ai>=0) return -1; if(bi>=0) return 1;
        return a.localeCompare(b,'zh-TW');
      });
      let html = '';
      sortedAreas.forEach(area => {
        const rows = groups[area].sort((a,b)=>{
          const tr=typeRank(a.type)-typeRank(b.type);
          if(tr!==0) return tr;
          return parseInt(a.code||0)-parseInt(b.code||0);
        });
        html += `<div class="list-group-hdr">${area}</div>`;
        rows.forEach(r => {
          const cleanP = parseFloat(String(r.price||0).replace(/,/g,''))||0;
          const t = r.type || '';
          const _si=APP._storeRow(r);
          html += `<div class="list-row" style="gap:0;position:relative" onclick="APP.openDetailS('opcode',${_si})">
            <span class="col-code">${r.code}</span>
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:1rem;font-weight:500;padding:0 4px" title="${r.name}">${r.name}</span>
            <div style="position:absolute;left:50%;transform:translateX(-50%);display:flex;gap:30px">
              <button class="add-center-btn" onclick="event.stopPropagation();APP.qAddCodeManual(${_si},false)" title="新增">＋</button>
              <button class="add-center-btn add-half-btn" onclick="event.stopPropagation();APP.qAddCodeManual(${_si},true)" title="半價">½</button>
            </div>
            ${t?`<span class="badge badge-${t}" style="font-size:.68rem;padding:1px 6px;flex-shrink:0">${t}</span>`:'<span style="width:52px"></span>'}
            <span class="col-price">${cleanP?'$'+cleanP.toLocaleString():''}</span>
          </div>`;
        });
      });
      el.innerHTML = html;
    } catch(e) { el.innerHTML = this.err(e); }
  },

  // ── Code Records ──
  async loadCodeRec() {
    this._clearStore();
    const el = document.getElementById('code-rec-list');
    el.innerHTML = this.loading();
    try {
      const [recs, opCodes] = await Promise.all([SHEETS.loadCodeRecords(), SHEETS.loadOpCodes()]);
      if(!recs.length) { el.innerHTML = this.empty(); return; }
      const typeMap = {};
      opCodes.forEach(r => { if(r.code) typeMap[r.code] = r.type || ''; });
      const resolveType = r => r.type || typeMap[r.code] || typeMap[(r.code||'').replace('*','')] || '';
      const TYPE_ORDER = ['Joint','Sports','Trauma','Spine','Hand','Tumor','ROI'];
      const typeRank = t => { const i=TYPE_ORDER.indexOf(t||''); return i===-1?TYPE_ORDER.length:i; };
      let html = '';
      let detailCtr = 0;
      this.groupByMonth(recs).forEach(([m, rows]) => {
        const total = rows.reduce((s,r)=>s+(parseFloat(String(r.price).replace(/,/g,''))||0)*(parseInt(r.qty)||1),0);
        html += `<div class="list-month-hdr">${m} <span class="month-badge">$${total.toLocaleString()}</span></div>`;
        // 右昌的術式與代碼獨立分組，子項仍按原始紀錄展開。
        const groups = {};
        rows.forEach(r => {
          const isYouchang = String(r.area || '').trim() === '右昌';
          const key = JSON.stringify([isYouchang, r.code || '', r.name || '']);
          if(!groups[key]) groups[key] = { code:r.code, name:r.name, price:r.price, isYouchang, type:resolveType(r), rows:[] };
          groups[key].rows.push(r);
        });
        const sorted = Object.values(groups).sort((a,b) => {
          if (a.isYouchang !== b.isYouchang) return a.isYouchang ? 1 : -1;
          const aN = a.rows.some(r=>this._isAddedToday('code', r.date+'|'+r.code));
          const bN = b.rows.some(r=>this._isAddedToday('code', r.date+'|'+r.code));
          if(aN&&!bN) return -1; if(!aN&&bN) return 1;
          return typeRank(a.type)-typeRank(b.type)||parseInt(a.code||0)-parseInt(b.code||0);
        });
        sorted.forEach(g => {
          const hasNew = g.rows.some(r=>this._isAddedToday('code', r.date+'|'+r.code));
          const totalQty = g.rows.reduce((s,r)=>s+(parseInt(r.qty)||1),0);
          const cleanP = parseFloat(String(g.price||0).replace(/,/g,''))||0;
          const totalVal = cleanP*totalQty;
          const t = g.type;
          const detailId = 'cr-det-'+(detailCtr++);
          const tagInner = g.isYouchang
            ? `<span class="col-area" style="width:auto;font-size:.75rem">右昌</span>`
            : (t?`<span class="badge badge-${t}" style="font-size:.65rem;padding:1px 5px">${t}</span>`:'');
          const subLine = totalQty>1&&cleanP?`<span class="mat-agg-sub">*${totalQty}=$${totalVal.toLocaleString()}</span>`:'';
          html += `<div class="list-row" onclick="APP.toggleCrDetail('${detailId}')">
            <span class="${hasNew?'new-dot':'dot-ph'}"></span>
            <span class="col-product" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.95rem;font-weight:500;padding:0 4px">${g.name}${subLine}</span>
            <span class="col-code" style="font-size:.83rem;color:var(--muted);flex-shrink:0">${g.code}</span>
            <span class="col-price">${cleanP?'$'+cleanP.toLocaleString():''}</span>
            <span class="col-qty">${totalQty}</span>
            <span class="col-type">${tagInner}</span>
          </div>`;
          html += `<div id="${detailId}" class="mat-detail-list" style="display:none">`;
          g.rows.forEach(r => {
            const _si = APP._storeRow(r);
            const isNew = this._isAddedToday('code', r.date+'|'+r.code);
            html += `<div class="mat-detail-row${isNew?' row-new':''}" onclick="APP.openDetailS('coderec',${_si})" style="cursor:pointer">
              <span class="${isNew?'new-dot':'dot-ph'}"></span>
              <span class="detail-date">${/^\d{4}\/\d{2}\/\d{2}/.test(r.date)?r.date.slice(5):r.date}</span>
              <span class="detail-patient" style="flex:1">${r.patient||'—'}</span>
              ${(parseInt(r.qty)||1)>1?`<span class="detail-qty"> *${r.qty}</span>`:''}
            </div>`;
          });
          html += `</div>`;
        });
      });
      el.innerHTML = html;
    } catch(e) { el.innerHTML = this.err(e); }
  },

  toggleCrDetail(detailId) {
    const el = document.getElementById(detailId);
    if (el) el.style.display = el.style.display === 'none' ? '' : 'none';
  },

  // ── Estimate — transposed: rows=labels, cols=months ──
  async loadEstimate() {
    this._clearStore();
    const thead = document.getElementById('est-thead');
    const tbody = document.getElementById('est-tbody');
    tbody.innerHTML = `<tr><td colspan="10" class="load-msg">載入中...</td></tr>`;
    try {
      const recs = await SHEETS.loadEstimate();
      if(!recs.length) { tbody.innerHTML = `<tr><td>${this.empty()}</td></tr>`; return; }
      // Column order: next month first, this month second, rest ascending
      const now = new Date();
      const pad = n => String(n).padStart(2,'0');
      const thisYM = `${now.getFullYear()}/${pad(now.getMonth()+1)}`;
      const nxt = new Date(now.getFullYear(), now.getMonth()+1, 1);
      const nextYM = `${nxt.getFullYear()}/${pad(nxt.getMonth()+1)}`;
      const sorted = [...recs].sort((a,b) => {
        const score = m => m===nextYM ? 0 : m===thisYM ? 1 : 2;
        const s = score(a.month) - score(b.month);
        return s !== 0 ? s : a.month.localeCompare(b.month);
      });
      // Header: only MM, no year
      const mLabel = m => { const p=m.split('/'); return p.length>=2 ? p[1].replace(/^0/,'')+' 月' : m; };
      thead.innerHTML = '<tr><th>項目</th>' +
        sorted.map(r=>`<th>${mLabel(r.month)}</th>`).join('') + '</tr>';
      // Row labels
      const labels = [
        { key:'estimate', label:'預估' },
        { key:'material', label:'醫材' },
        { key:'zhongzheng', label:'中正' },
        { key:'clinic', label:'門診' },
        { key:'youchang', label:'右昌' },
      ];
      tbody.innerHTML = labels.map((lb,li) => {
        const isTotal = li===0;
        return `<tr class="${isTotal?'est-total-row':''}">
          <td>${lb.label}</td>
          ${sorted.map(r=>{
            const v=r[lb.key];
            return `<td>${v&&v!=='0'?Number(String(v).replace(/,/g,'')).toLocaleString():'-'}</td>`;
          }).join('')}
        </tr>`;
      }).join('');
    } catch(e) { tbody.innerHTML = `<tr><td>${this.err(e)}</td></tr>`; }
  },

  // ── Clinic — sorted by clinicProducts order ──
  async loadClinic() {
    this._clearStore();
    const el = document.getElementById('clinic-content');
    el.innerHTML = this.loading();
    try {
      const [products, records] = await Promise.all([SHEETS.loadClinicProducts(), SHEETS.loadClinicRecords()]);
      this._clinicProds = products;
      // Build product order map for sorting records
      // Fixed sort order for clinic records display
      // Self-pay items use SELF_ORDER; records use REC_ORDER
      const prodOrder = {};
      this.CLINIC_REC_ORDER.forEach((name,i) => { prodOrder[name] = i; });
      products.forEach((p) => { if(!(p.name in prodOrder)) prodOrder[p.name] = this.CLINIC_REC_ORDER.length + Object.keys(prodOrder).length; });

      let html = '';
      // Self-pay price list
      html += `<div class="clinic-section-hdr">自費項目</div>`;
      const sortedProds = [...products].sort((a,b) => {
        const ai = this.CLINIC_SELF_ORDER.indexOf(a.name), bi = this.CLINIC_SELF_ORDER.indexOf(b.name);
        const an = ai<0 ? 999+products.indexOf(a) : ai;
        const bn = bi<0 ? 999+products.indexOf(b) : bi;
        return an - bn;
      });
      sortedProds.forEach(r => {
        const cleanP = String(r.price||'').replace(/,/g,'').trim();
        html += `<div class="list-row" style="gap:0;position:relative">
          <span style="font-weight:600;font-size:1rem;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.name}</span>
          <button class="add-center-btn" onclick="APP.qAddClinic('${r.name.replace(/'/g,"\\'")}','${cleanP}')" title="快速新增門診記錄" style="position:absolute;left:50%;transform:translateX(-50%);flex-shrink:0">＋</button>
          <span class="col-price" style="flex:none">${cleanP?'$'+Number(cleanP).toLocaleString():'免費'}</span>
        </div>`;
      });

      // Records section
      const today = this.toISO(this.today());
      html += `<div class="clinic-section-hdr">門診記錄</div>`;
      this.groupByMonth(records).forEach(([m,rows]) => {
        const mTotal = rows.reduce((s,r)=>{
          return s+(parseFloat(String(r.price||0).replace(/,/g,''))||0)*(parseInt(r.qty)||1);
        },0);
        html += `<div class="list-month-hdr" style="top:44px">${m} <span class="month-badge">$${mTotal.toLocaleString()}</span></div>`;
        // Sort by product order in self-pay list
        const sortedRows = [...rows].sort((a,b)=>{
          const oa = prodOrder[a.product]??999, ob = prodOrder[b.product]??999;
          return oa!==ob ? oa-ob : b.date.localeCompare(a.date);
        });
        sortedRows.forEach(r => {
          const isNew = this.toISO(r.date) === today;
          const _si=APP._storeRow(r);
          const cleanP=parseFloat(String(r.price||0).replace(/,/g,''))||0;
          const rowTotal=cleanP*(parseInt(r.qty)||1);
          html += `<div class="list-row${isNew?' row-new':''}" onclick="APP.openDetailS('clinic',${_si})">
            ${isNew?'<span class="new-dot"></span>':'<span class="dot-ph"></span>'}
            <span class="col-date">${r.date.substring(5)}</span>
            <span class="col-product">${r.product}</span>
            <span class="col-qty">${r.qty}</span>
            <span class="col-price">${rowTotal?'$'+rowTotal.toLocaleString():''}</span>
          </div>`;
        });
      });

      el.innerHTML = html;
    } catch(e) { el.innerHTML = this.err(e); }
  },

  // ── Quick adds ──
  async qAddMat(brand, product, price) {
    try { await SHEETS.quickAddMat(brand, product, price); this._markAddedToday('mat', SHEETS.nowDate()+'|'+brand+'|'+product+'|門診'); this.toast(`✅ 已新增 ${product}`); }
    catch(e) { this.toast('❌ '+e.message); }
  },
  async qAddCode(name, code, price, area, type='', patient='') {
    try { await SHEETS.quickAddCode({name,code,price,area,type,patient}); this._markAddedToday('code', SHEETS.nowDate()+'|'+code); this.toast(`✅ 已新增 ${name}`); }
    catch(e) { this.toast('❌ '+e.message); }
  },
  async qAddCodeHalf(name, code, price, area, type='', patient='') {
    const halfPrice = Math.round(parseFloat(String(price).replace(/,/g,'')) / 2);
    try { await SHEETS.quickAddCode({name:name+'*', code:code+'*', price:halfPrice, area, type, patient}); this._markAddedToday('code', SHEETS.nowDate()+'|'+(code+'*')); this.toast(`✅ 已新增 ${name}*（$${halfPrice.toLocaleString()}）`); }
    catch(e) { this.toast('❌ '+e.message); }
  },
  qAddCodeManual(idx, isHalf) {
    const r = this._getRow(idx);
    if(!r) return;
    if(isHalf) this.qAddCodeHalf(r.name, r.code, r.price, r.area, r.type||'', '手動');
    else this.qAddCode(r.name, r.code, r.price, r.area, r.type||'', '手動');
  },
  async qAddClinic(name, price) {
    const date = SHEETS.nowDate();
    try {
      await SHEETS.quickAddClinic(name, price, date);
      this._markAddedToday('clinic', date+'|'+name);
      this.toast(`✅ 已新增 ${name}`);
      this.loadClinic();
    }
    catch(e) { this.toast('❌ '+e.message); }
  },
  async markDone(row) {
    try {
      await SHEETS.setDone(row);
      this.toastUndo('✅ 已標記完成', async () => { await SHEETS.setUndone(row); this.loadMatRec(true); });
      this.loadMatRec(true);
    } catch(e) { this.toast('❌ '+e.message); }
  },

  // ── Detail Modal via store index (avoids HTML encoding issues) ──
  openDetailS(type, idx, fromSearch) {
    const r = this._getRow(idx);
    if(!r) return;
    this._detailFromSearch = !!fromSearch;
    this._detailType = type;
    this._detailData = r;
    this._renderDetail(type, r);
  },

  // ── Patient History ──
  async openPatientHistory(name) {
    document.getElementById('ph-title').textContent = name;
    document.getElementById('ph-body').innerHTML = this.loading();
    this.openModal('modal-patient-history');
    try {
      const [ops, tracks] = await Promise.all([SHEETS.loadOpRecords(), SHEETS.loadTrackRecords()]);
      const all = [
        ...ops.filter(r => r.name === name).map(r => ({...r, _type:'sx'})),
        ...tracks.filter(r => r.name === name).map(r => ({...r, _type:'track'}))
      ].sort((a, b) => this.dateNum(b.date) - this.dateNum(a.date));
      if (!all.length) {
        document.getElementById('ph-body').innerHTML = '<div style="color:var(--muted);padding:24px 0;text-align:center">無紀錄</div>';
        return;
      }
      let html = '';
      all.forEach(r => {
        const _si = APP._storeRow(r);
        const trackBadge = r._type === 'track' ? '<span style="font-size:.7rem;color:var(--muted);flex-shrink:0">追蹤</span>' : '';
        html += `<div class="list-row" onclick="APP.closeModal('modal-patient-history');APP.openDetailS('${r._type}',${_si})">
          <span style="min-width:72px;font-size:.82rem;color:var(--muted);flex-shrink:0">${r.date||''}</span>
          <span class="badge badge-${r.type}" style="flex-shrink:0">${r.type||'-'}</span>
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.9rem">${r.opName||''}</span>
          <span style="font-size:.82rem;color:var(--muted);min-width:36px;text-align:right;flex-shrink:0">${r.location||''}</span>
          ${trackBadge}
        </div>`;
      });
      document.getElementById('ph-body').innerHTML = html;
    } catch(e) { document.getElementById('ph-body').innerHTML = this.err(e); }
  },

  // ── Duplicate check ──
  async _checkDuplicate(name, date) {
    const ops = await SHEETS.loadOpRecords();
    return ops.some(r => r.name === name && r.date === date);
  },

  // ── Detail Modal — hide _row / internal IDs ──
  openDetail(type, encoded) {
    const r = JSON.parse(decodeURIComponent(encoded));
    this._detailType = type;
    this._detailData = r;
    this._renderDetail(type, r);
  },

  _renderDetail(type, r) {    const titles = { sx:'手術紀錄', track:'追蹤', mat:'骨材記錄', selfpay:'自費醫材', opcode:'OP代碼', coderec:'代碼紀錄', clinic:'門診記錄' };
    document.getElementById('detail-title').textContent = titles[type] || '詳情';

    const field = (label, val) => val ? `<div class="detail-field"><div class="detail-label">${label}</div><div class="detail-val">${val}</div></div>` : '';

    let content = '';
    if(type==='sx'||type==='track') {
      content = field('日期',r.date)+field('院區',r.area)+field('病歷號',r.mrn)+(type==='track'?field('診所ID',r.clinicId):'')+field('姓名',r.name)+field('類型',r.type)+field('手術名稱',r.opName)+field('部位',r.location)+field('骨材',r.implant)+(type==='sx'?field('代碼',r.codes):'')+field('備註',r.note);
    } else if(type==='mat') {
      const cleanP=parseFloat(String(r.price||0).replace(/,/g,''))||0;
      const total=cleanP*(parseInt(r.qty)||1);
      content = field('廠牌',r.brand)+field('產品',r.product)+field('日期',r.date)+field('單價',cleanP?'$'+cleanP.toLocaleString():'')+field('數量',r.qty)+field('總價',total?'$'+total.toLocaleString():'')+field('狀態',!r.done?.trim()?'已完成':'未完成');
    } else if(type==='selfpay') {
      content = field('廠牌',r.brand)+field('產品',r.product)+field('類型',r.type)+field('單價',r.price?'$'+Number(String(r.price).replace(/,/g,'')).toLocaleString():'')+field('醫院',r.hospital);
    } else if(type==='opcode') {
      content = field('代碼',r.code)+field('術式',r.name)+field('單價',r.price?'$'+Number(String(r.price).replace(/,/g,'')).toLocaleString():'')+field('院區',r.area);
    } else if(type==='coderec') {
      const cleanP=parseFloat(String(r.price||0).replace(/,/g,''))||0;
      content = field('術式',r.name)+field('代碼',r.code)+field('日期',r.date)+field('單價',cleanP?'$'+cleanP.toLocaleString():'')+field('數量',r.qty)+field('院區',r.area);
    } else if(type==='clinic') {
      const cleanP2=parseFloat(String(r.price||0).replace(/,/g,''))||0;
      const rowTot=cleanP2*(parseInt(r.qty)||1);
      content = field('日期',r.date)+field('產品',r.product)+field('單價',cleanP2?'$'+cleanP2.toLocaleString():'')+field('數量',r.qty)+field('總價',rowTot?'$'+rowTot.toLocaleString():'');
    }
    document.getElementById('detail-body').innerHTML = content;
    document.getElementById('detail-edit-btn').style.display = '';
    document.getElementById('detail-track-btn').style.display = type === 'sx' ? '' : 'none';
    document.getElementById('detail-sx-btn').style.display = type === 'track' ? '' : 'none';
    document.getElementById('modal-detail').classList.add('open');
  
  },
  openEdit() {
    const type = this._detailType, r = this._detailData;
    this._detailFromSearch = false; // 進入編輯不回到搜尋
    this.closeModal('modal-detail');
    try {
    const editModalMap = { sx:'modal-edit-sx', track:'modal-edit-track', mat:'modal-edit-mat', selfpay:'modal-edit-selfpay', opcode:'modal-edit-opcode', coderec:'modal-edit-coderec', clinic:'modal-edit-clinic' };
    const m = editModalMap[type];
    if(!m) return;
    this.openModal(m, true); // open modal FIRST so inputs are visible before value assignment (avoids iOS display:none→flex reset bug)
    if(type==='sx'||type==='track') {
      const pfx = type==='sx'?'es':'et';
      document.getElementById(pfx+'-date').value = this.toISO(r.date);
      // Area chips
      const areaVal = r.area||'中正';
      document.getElementById(pfx+'-area-val').value = areaVal;
      document.querySelectorAll(`#modal-edit-${type==='sx'?'sx':'track'} .chip.area`).forEach(c=>{
        c.classList.toggle('on', c.textContent.trim()===areaVal);
      });
      const cidWrap=document.getElementById(pfx+'-clinicid-wrap');
      if(cidWrap) cidWrap.style.display=(areaVal==='右昌'||areaVal==='診所')?'':'none';
      document.getElementById(pfx+'-mrn') && (document.getElementById(pfx+'-mrn').value=r.mrn||'');
      document.getElementById(pfx+'-clinicid') && (document.getElementById(pfx+'-clinicid').value=r.clinicId||'');
      document.getElementById(pfx+'-name').value   = r.name||'';
      document.getElementById(pfx+'-loc').value    = r.location||'';
      document.getElementById(pfx+'-note').value   = r.note||'';
      // Type chips
      const typeVal=r.type||'';
      document.getElementById(pfx+'-type-val').value=typeVal;
      document.querySelectorAll(`#${pfx}-type-chips .chip`).forEach(c=>{
        c.classList.toggle('on',c.textContent.trim()===typeVal);
      });
      if(type==='sx') {
        // opname select
        const names=(SHEETS.opCats||[]).filter(c=>c.type.trim()===typeVal).map(c=>c.name);
        const esSel=document.getElementById('es-opname-sel');
        if(esSel) esSel.innerHTML='<option value="">▾ 選</option>'+names.map(n=>`<option value="${n}">${n}</option>`).join('');
        document.getElementById('es-opname').value=r.opName||'';
        // bone chips — init directly
        APP.initEsBoneChips(typeVal, r.implant||'');
        // Load existing codes for editing
        SHEETS.loadOpCodes().then(allCodes => {
          this._editOpCodes = (r.codes||'').split(',').filter(Boolean).map(code => {
            const base = code.replace('*','');
            const found = allCodes.find(c=>c.code===base);
            const half = code.endsWith('*');
            return { code, name:(found?.name||base)+(half?'*':''), price:half?Math.round(parseFloat(String(found?.price||0).replace(/,/g,''))/2):(found?.price||''), type:found?.type||'' };
          });
          this._renderPendingCodes('es-codes-chips', this._editOpCodes);
        });
      } else {
        // Populate et-opname select
        const etNames=(SHEETS.opCats||[]).filter(c=>c.type.trim()===typeVal).map(c=>c.name);
        const etSel=document.getElementById('et-opname-sel');
        if(etSel) etSel.innerHTML='<option value="">▾ 選</option>'+etNames.map(n=>`<option value="${n}">${n}</option>`).join('');
        document.getElementById('et-opname').value=r.opName||'';
        APP.initEtBoneChips(typeVal, r.implant||'');
      }
    } else if(type==='mat') {
      document.getElementById('em-brand').value   = r.brand||'';
      document.getElementById('em-product').value = r.product||'';
      document.getElementById('em-date').value    = r.date||'';
      document.getElementById('em-price').value   = this.cleanNum(r.price);
      document.getElementById('em-qty').value     = r.qty||'1';
      const isDone = !r.done?.trim();
      document.getElementById('em-done-val').value = isDone?'true':'false';
      document.getElementById('em-done-y').classList.toggle('on',isDone);
      document.getElementById('em-done-n').classList.toggle('on',!isDone);
    } else if(type==='selfpay') {
      document.getElementById('esp-brand').value   = r.brand||'';
      document.getElementById('esp-product').value = r.product||'';
      document.getElementById('esp-price').value   = r.price||'';
      document.getElementById('esp-hosp').value    = r.hospital||'';
    } else if(type==='opcode') {
      document.getElementById('eoc-code').value  = r.code||'';
      document.getElementById('eoc-name').value  = r.name||'';
      document.getElementById('eoc-price').value = this.cleanNum(r.price);
      document.getElementById('eoc-area').value  = r.area||'';
    } else if(type==='coderec') {
      document.getElementById('ecr-name').value  = r.name||'';
      document.getElementById('ecr-code').value  = r.code||'';
      document.getElementById('ecr-date').value  = r.date||'';
      document.getElementById('ecr-price').value = this.cleanNum(r.price);
      document.getElementById('ecr-qty').value   = r.qty||'1';
      document.getElementById('ecr-area').value  = r.area||'';
    } else if(type==='clinic') {
      document.getElementById('ecl-date').value    = r.date||'';
      document.getElementById('ecl-product').value = r.product||'';
      document.getElementById('ecl-price').value   = this.cleanNum(r.price);
      document.getElementById('ecl-qty').value     = r.qty||'1';
    }
    } catch(e) { console.error('openEdit error:', e); this.toast('⚠️ 開啟修改失敗: '+e.message); }
  },

  _lockSaveBtn(modalId) {
    const btn = document.querySelector(`#${modalId} .btn-save`);
    if (btn) { btn.disabled = true; btn.textContent = '儲存中...'; }
    return btn;
  },
  _unlockSaveBtn(btn) {
    if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
  },

  async saveEdit() {
    if (this._savingEdit) return;
    this._savingEdit = true;
    const type=this._detailType, r=this._detailData;
    const modalMap={sx:'modal-edit-sx',track:'modal-edit-track',mat:'modal-edit-mat',selfpay:'modal-edit-selfpay',opcode:'modal-edit-opcode',coderec:'modal-edit-coderec',clinic:'modal-edit-clinic'};
    const btn = this._lockSaveBtn(modalMap[type]||'');
    const markers = [];
    try {
      if(type==='sx') {
        const esDate=document.getElementById('es-date').value.replace(/-/g,'/');
        const oldName = r.name || '';
        const newName = document.getElementById('es-name').value;
        const opName = document.getElementById('es-opname').value;
        const oldImplant = r.implant || '';
        const newImplant = document.getElementById('es-bone-val').value || '';
        await SHEETS.updateSurgery(r._row,{date:esDate,area:document.getElementById('es-area-val').value,mrn:document.getElementById('es-mrn').value,clinicId:document.getElementById('es-clinicid')?.value||'',name:newName,type:document.getElementById('es-type-val').value,opName,location:document.getElementById('es-loc').value,implant:newImplant,note:document.getElementById('es-note').value});
        const oldDate = r.date || '';
        const dateChanged = this.toISO(oldDate) !== this.toISO(esDate);
        if (dateChanged || String(r.opName || '').trim() !== opName.trim()) {
          this.queueCalendar(esDate, oldDate);
        }
        markers.push(this._markAddedToday('sx', esDate+'|'+newName));
        if (oldName && newName && oldName !== newName) {
          await SHEETS.updatePatientInMatRec(oldName, newName, oldDate || esDate);
          try { await SHEETS.updatePatientInCodeRec(oldName, newName, esDate); } catch(e2) {}
        }
        if (dateChanged && oldDate && esDate && oldImplant === newImplant) {
          try { await SHEETS.updateMatRecDate(newName, oldDate, esDate); } catch(e2) {}
        }
        // Sync codes: update K col + OP代碼記錄
        const editCodeStr = (this._editOpCodes||[]).map(c=>c.code).join(',');
        const origCodeStr = (r.codes||'').replace(/\s/g,'');
        await SHEETS.updateOpCodes(r._row, editCodeStr);
        const codesChanged = editCodeStr !== origCodeStr;
        try {
          const editArea = document.getElementById('es-area-val').value || r.area || '中正';
          if (!codesChanged && dateChanged) {
            // 只改日期：直接更新代碼紀錄的日期欄位
            await SHEETS.updateCodeRecDate(newName, oldDate, esDate);
          } else if (codesChanged) {
            // 代碼有變：刪除舊記錄重新寫入
            await SHEETS.deleteCodesByPatient(oldDate ? oldDate.substring(0,7) : esDate.substring(0,7), newName);
            for(const c of (this._editOpCodes||[])) {
              await SHEETS.quickAddCode({name:c.name, code:c.code, price:c.price, area:editArea, type:c.type||'', patient:newName, date:esDate});
              this._markAddedToday('code', esDate+'|'+c.code);
            }
          }
        } catch(e2) { this.toast('⚠️ 代碼同步失敗'); }
        this._editOpCodes = [];
        this.closeModal('modal-edit-sx'); this.loadSurgery();
        if (oldImplant !== newImplant) {
          try {
            await SHEETS.deleteMatRecByPatientDate(newName, oldDate || esDate);
            if (newImplant) {
              const matProds = await SHEETS.loadMatProducts();
              const boneSels = this._parseImplantToSelections(newImplant, SHEETS.boneCats || []);
              for (const s of boneSels) {
                if (!s.product) continue;
                const prod = matProds.find(p=>p.brand===s.brand && p.product===s.product) || matProds.find(p=>p.product===s.product);
                const brand = s.brand||prod?.brand||s.product;
                await SHEETS.addMatFromSurgery({ date:esDate, brand, product:s.product, price:prod?.price||'', qty:s.qty||1, patient:newName });
                markers.push(this._markAddedToday('mat', [esDate, brand, s.product, newName].join('|')));
              }
            }
            this.toast('✅ 骨材記錄已同步修改');
          } catch(e2) { this.toast('⚠️ 骨材記錄同步失敗'); }
        }
      } else if(type==='track') {
        const etDate=document.getElementById('et-date').value.replace(/-/g,'/');
        await SHEETS.updateTrack(r._row,{date:etDate,area:document.getElementById('et-area-val').value,mrn:document.getElementById('et-mrn').value,clinicId:document.getElementById('et-clinicid')?.value||'',name:document.getElementById('et-name').value,type:document.getElementById('et-type-val').value,opName:document.getElementById('et-opname').value,location:document.getElementById('et-loc').value,implant:document.getElementById('et-bone-val')?.value||'',note:document.getElementById('et-note').value});
        this.closeModal('modal-edit-track'); this.loadTrack();
      } else if(type==='mat') {
        const d = {
          brand:document.getElementById('em-brand').value,
          product:document.getElementById('em-product').value,
          date:document.getElementById('em-date').value,
          price:document.getElementById('em-price').value,
          qty:document.getElementById('em-qty').value,
          done:document.getElementById('em-done-val').value,
          patient:r.patient||'',
        };
        await SHEETS.updateMatRow(r._row, d);
        markers.push(this._markAddedToday('mat', [d.date, d.brand, d.product, d.patient].join('|')));
        this.closeModal('modal-edit-mat'); this.loadMatRec();
      } else if(type==='selfpay') {
        const rawPrice = document.getElementById('esp-price').value.trim();
        const d={brand:document.getElementById('esp-brand').value,product:document.getElementById('esp-product').value,price:rawPrice,hospital:document.getElementById('esp-hosp').value};
        const oldPrice = this.cleanNum(r.price);
        const newPrice = this.cleanNum(rawPrice);
        const sync = (oldPrice !== newPrice) && confirm(`單價從 $${oldPrice} 改為 $${newPrice}\n是否同步更新骨材記錄中所有「${d.brand} ${d.product}」的價格？`);
        await SHEETS.updateSelfPay(r._row, d, sync, !!r.itemId);
        this.closeModal('modal-edit-selfpay'); this.loadSelfPay();
        if(sync) this.loadMatRec();
      } else if(type==='opcode') {
        const d={code:document.getElementById('eoc-code').value,name:document.getElementById('eoc-name').value,price:document.getElementById('eoc-price').value,area:document.getElementById('eoc-area').value,type:document.getElementById('eoc-type')?.value||r.type||''};
        const oldPrice = String(r.price||'').replace(/,/g,'');
        const newPrice = String(d.price||'').replace(/,/g,'');
        const sync = (oldPrice !== newPrice) && confirm(`單價從 $${oldPrice} 改為 $${newPrice}\n是否同步更新代碼紀錄中所有「${d.name}（${d.code}）」的價格？`);
        await SHEETS.updateOpCode(r._row, d, sync);
        this.closeModal('modal-edit-opcode'); this.loadOpCode();
        if(sync) this.loadCodeRec();
      } else if(type==='coderec') {
        await SHEETS.updateCodeRec(r._row,{name:document.getElementById('ecr-name').value,code:document.getElementById('ecr-code').value,date:document.getElementById('ecr-date').value,price:document.getElementById('ecr-price').value,qty:document.getElementById('ecr-qty').value,area:document.getElementById('ecr-area').value});
        this.closeModal('modal-edit-coderec'); this.loadCodeRec();
      } else if(type==='clinic') {
        await SHEETS.updateClinicRec(r._row,{date:document.getElementById('ecl-date').value,product:document.getElementById('ecl-product').value,price:document.getElementById('ecl-price').value,qty:document.getElementById('ecl-qty').value});
        this.closeModal('modal-edit-clinic'); this.loadClinic();
      }
      const markerResults = await Promise.all(markers);
      this.toast(markerResults.includes(false) ? '已更新，橘燈未能同步至新增記錄' : '✅ 已更新');
    } catch(e) { this.toast('❌ '+e.message); }
    finally { this._savingEdit = false; this._unlockSaveBtn(btn); }
  },

  async deleteDetail() {
    const type=this._detailType, r=this._detailData;
    if(!confirm('確定刪除？')) return;
    const tabMap={sx:'op',track:'track',mat:'matRec',selfpay:'matProd',opcode:'opCode',coderec:'codeRec',clinic:'clinic'};
    const colMap={sx:['A','J'],track:['A','J'],mat:['A','G'],selfpay:['A','F'],opcode:['A','E'],coderec:['A','H'],clinic:['A','E']};
    const cacheMap={sx:'op',track:'track',mat:'matRec2',selfpay:'matProd',opcode:'opCode',coderec:'codeRec2',clinic:'clinic2'};
    const uidMap={};
    try {
      const tab=SHEETS.T[tabMap[type]], cols=colMap[type];
      const uid = uidMap[type];
      const usageId = uid ? (r.usageId||'') : '';
      await SHEETS.deleteRow(tab, r._row, cols[0], cols[1], cacheMap[type],
        usageId, uid?.range, uid?.col);
      if (type === 'sx') this.queueCalendar(r.date);
      this._detailFromSearch = false;
      this.closeModal('modal-detail');
      this.toast('🗑 已刪除');
      this.refresh();
      if (type === 'sx' && r.name && r.date) {
        try {
          const deleted = await SHEETS.deleteMatRecByPatientDate(r.name, r.date);
          if (deleted > 0) this.toast('✅ 骨材記錄已同步刪除');
        } catch(e2) { this.toast('⚠️ 骨材記錄同步失敗'); }
      }
    } catch(e) { this.toast('❌ '+e.message); }
  },

  async moveToTrack() {
    const r = this._detailData;
    if(!r) return;
    if(!confirm('將此手術紀錄移至追蹤？')) return;
    try {
      await SHEETS.addTrack({ date:r.date, area:r.area, mrn:r.mrn||'', clinicId:r.clinicId||'', name:r.name, type:r.type, opName:r.opName, location:r.location, implant:r.implant, note:r.note, codes:r.codes||'' });
      await SHEETS.deleteRow(SHEETS.T.op, r._row, 'A', 'K', 'op', r.usageId||'', 'A2:K500', 10);
      this.queueCalendar(r.date);
      this._detailFromSearch = false;
      this.closeModal('modal-detail');
      this.toast('✅ 已移至追蹤');
      this.refresh();
      if (r.name && r.date) {
        try {
          const deleted = await SHEETS.deleteMatRecByPatientDate(r.name, r.date);
          if (deleted > 0) this.toast('✅ 骨材記錄已同步刪除');
        } catch(e2) { this.toast('⚠️ 骨材記錄同步失敗'); }
        try {
          const deletedCodes = await SHEETS.deleteCodesByPatient(r.date.substring(0,7), r.name);
          if (deletedCodes > 0) this.toast('✅ 代碼紀錄已同步刪除');
        } catch(e2) { this.toast('⚠️ 代碼記錄同步失敗'); }
      }
    } catch(e) { this.toast('❌ '+e.message); }
  },

  async moveToSx() {
    const r = this._detailData;
    if(!r) return;
    const hasCodes = r.codes && r.codes.trim();
    const hasImplant = r.implant && r.implant.trim();
    if(!hasCodes && !hasImplant) {
      if(!confirm('此追蹤紀錄無代碼及骨材資料，確定仍要移回手術紀錄？')) return;
    } else {
      if(!confirm('將此追蹤紀錄移回手術紀錄？')) return;
    }
    try {
      await SHEETS.addOp({ date:r.date, area:r.area, mrn:r.mrn||'', clinicId:r.clinicId||'', name:r.name, type:r.type, opName:r.opName, location:r.location, implant:r.implant, note:r.note, codes:r.codes||'' });
      this.queueCalendar(r.date);
      this._markAddedToday('sx', r.date+'|'+r.name);
      await SHEETS.deleteRow(SHEETS.T.track, r._row, 'A', 'K', 'track', r.usageId||'', 'A2:K500', 10);
      // Re-add codes to OP代碼記錄
      if(hasCodes) {
        const allCodes = await SHEETS.loadOpCodes();
        const month = r.date.substring(0,7);
        for(const code of r.codes.split(',').filter(Boolean)) {
          const base = code.replace('*','');
          const half = code.endsWith('*');
          const master = allCodes.find(c=>c.code===base);
          if(!master) continue;
          const price = half ? Math.round(parseFloat(String(master.price||0).replace(/,/g,''))/2) : (parseFloat(String(master.price||0).replace(/,/g,''))||0);
          const name = master.name+(half?'*':'');
          const codeVal = master.code+(half?'*':'');
          await SHEETS.quickAddCode({name, code:codeVal, price, area:r.area||'中正', type:master.type||'', date:r.date, patient:r.name});
          this._markAddedToday('code', r.date+'|'+codeVal);
        }
      }
      // Re-add bone materials to 醫材記錄
      if(hasImplant) {
        const matProds = await SHEETS.loadMatProducts();
        const boneSels = this._parseImplantToSelections(r.implant, SHEETS.boneCats||[]);
        for(const s of boneSels) {
          if(!s.product) continue;
          const prod = matProds.find(p=>p.brand===s.brand&&p.product===s.product)||matProds.find(p=>p.product===s.product);
          const matBrand = s.brand||prod?.brand||s.product;
          await SHEETS.addMatFromSurgery({date:r.date, brand:matBrand, product:s.product, price:prod?.price||'', qty:s.qty||1, patient:r.name});
          this._markAddedToday('mat', r.date+'|'+matBrand+'|'+s.product+'|'+r.name);
        }
      }
      this._detailFromSearch = false;
      this.closeModal('modal-detail');
      this.toast('✅ 已移回手術紀錄');
      this.refresh();
    } catch(e) { this.toast('❌ '+e.message); }
  },

  async moveToTrack() {
    const r = this._detailData;
    if(!r) return;
    if(!confirm('將此手術紀錄移至追蹤？')) return;
    try {
      await SHEETS.addTrack({ date:r.date, area:r.area, mrn:r.mrn||'', clinicId:r.clinicId||'', name:r.name, type:r.type, opName:r.opName, location:r.location, implant:r.implant, note:r.note });
      await SHEETS.deleteRow(SHEETS.T.op, r._row, 'A', 'K', 'op', r.usageId||'', 'A2:K500', 10);
      this.queueCalendar(r.date);
      this._detailFromSearch = false;
      this.closeModal('modal-detail');
      this.toast('✅ 已移至追蹤');
      this.refresh();
    } catch(e) { this.toast('❌ '+e.message); }
  },

  async moveToSx() {
    const r = this._detailData;
    if(!r) return;
    if(!confirm('將此追蹤紀錄移回手術紀錄？')) return;
    try {
      await SHEETS.addOp({ date:r.date, area:r.area, mrn:r.mrn||'', clinicId:r.clinicId||'', name:r.name, type:r.type, opName:r.opName, location:r.location, implant:r.implant, note:r.note });
      this.queueCalendar(r.date);
      await SHEETS.deleteRow(SHEETS.T.track, r._row, 'A', 'K', 'track', r.usageId||'', 'A2:K500', 10);
      this._detailFromSearch = false;
      this.closeModal('modal-detail');
      this.toast('✅ 已移回手術紀錄');
      this.refresh();
    } catch(e) { this.toast('❌ '+e.message); }
  },

  toggleDone(val) {
    document.getElementById('em-done-val').value=val;
    document.getElementById('em-done-y').classList.toggle('on',val==='true');
    document.getElementById('em-done-n').classList.toggle('on',val==='false');
  },

  // ── New record save ──
  async saveOp() {
    if(this._savingOp) return;
    const d={date:document.getElementById('s-date').value.replace(/-/g,'/'),area:document.getElementById('s-area-val').value,mrn:document.getElementById('s-mrn').value.trim(),clinicId:document.getElementById('s-clinicid')?.value.trim()||'',name:document.getElementById('s-name').value.trim(),type:document.getElementById('s-type-val').value,opName:document.getElementById('s-opname').value,location:document.getElementById('s-location').value.trim(),implant:document.getElementById('s-bone-val').value,note:document.getElementById('s-note').value.trim()};
    if(!d.date||!d.name){this.toast('請填入日期和姓名');return;}
    if (this._scanEditIdx != null && !/^\d+$/.test(d.mrn)) {
      this.toast('請填入正確的病歷號');
      return;
    }
    if(await this._checkDuplicate(d.name, d.date) && !confirm(`${d.date} 已有「${d.name}」的手術紀錄，確定仍要新增？`)) return;
    this._savingOp = true;
    const btn=this._lockSaveBtn('modal-op');
    const fromScan = this._scanEditIdx != null;
    try{
      const catalog = fromScan && d.implant ? await SHEETS.loadMatProducts() : [];
      const scanned = fromScan ? this._matchScanImplants(d.implant.split(' , '), catalog, d.area) : [];
      if (fromScan) {
        d.implant = this._formatScanImplants(scanned, catalog);
      }
      d.codes = (this._pendingOpCodes||[]).map(c=>c.code).join(',');
      await SHEETS.addOp(d);
      this.queueCalendar(d.date);
      this._markAddedToday('sx', d.date+'|'+d.name);
      // Write codes (_pendingOpCodes pre-populated from matchedCodes in scanEdit)
      for(const c of (this._pendingOpCodes||[])) {
        await SHEETS.quickAddCode({ name:c.name, code:c.code, price:c.price, area:d.area, type:c.type||'', patient:d.name, date:d.date });
        this._markAddedToday('code', d.date+'|'+c.code);
      }
      this._pendingOpCodes = [];
      // Sync bone chips → 骨材記錄
      if (fromScan) {
        for (const c of scanned) {
          await SHEETS.addMatFromSurgery({ date:d.date, brand:c.brand, product:c.product, price:c.price || '', qty:c.qty, patient:d.name });
          this._markAddedToday('mat', [d.date, c.brand, c.product, d.name].join('|'));
        }
      } else if (d.implant) {
        const matProds = await SHEETS.loadMatProducts();
        const boneSels = this._parseImplantToSelections(d.implant, SHEETS.boneCats || []);
        for (const s of boneSels) {
          if (!s.product) continue;
          const prod = matProds.find(p => p.brand === s.brand && p.product === s.product)
                    || matProds.find(p => p.product === s.product);
          const matBrand = s.brand || prod?.brand || s.product;
          await SHEETS.addMatFromSurgery({
            date: d.date, brand: matBrand, product: s.product,
            price: prod?.price || '', qty: s.qty || 1, patient: d.name
          });
          this._markAddedToday('mat', d.date+'|'+matBrand+'|'+s.product+'|'+d.name);
        }
      }
      this.closeModal('modal-op');
      this.toast('✅ 已儲存');
      this.loadSurgery();
      // Clear form fields for next entry
      document.getElementById('s-mrn').value='';
      if(document.getElementById('s-clinicid')) document.getElementById('s-clinicid').value='';
      document.getElementById('s-name').value='';
      document.getElementById('s-location').value='';
      document.getElementById('s-note').value='';
      document.getElementById('s-bone-val').value='';
      this._pendingOpCodes = [];
      const sCodesChips = document.getElementById('s-codes-chips');
      if(sCodesChips) sCodesChips.innerHTML='';
      document.getElementById('s-opname').value='';
      document.getElementById('s-type-val').value='Joint';
      document.querySelectorAll('#modal-op .chip:not(.area)').forEach(c=>{c.classList.remove('on');if(c.textContent.trim()==='Joint')c.classList.add('on');});
      this._initBoneWrap('s-bone-wrap','s-bone-val','Joint','');
      document.querySelectorAll('#modal-op .chip.area').forEach(c=>{c.classList.toggle('on',c.textContent.trim()==='中正');});
      document.getElementById('s-area-val').value='中正';
      if(document.getElementById('s-clinicid-wrap')) document.getElementById('s-clinicid-wrap').style.display='none';
    }
    catch(e){this.toast('❌ '+e.message);}
    finally{this._savingOp = false; this._unlockSaveBtn(btn);}
  },
  async saveTrack() {
    if(this._savingTrack) return;
    const d={date:document.getElementById('tk-date').value.replace(/-/g,'/'),area:document.getElementById('tk-area-val').value,mrn:document.getElementById('tk-mrn').value.trim(),clinicId:document.getElementById('tk-clinicid')?.value.trim()||'',name:document.getElementById('tk-name').value.trim(),type:document.getElementById('tk-type-val').value,opName:document.getElementById('tk-opname').value.trim(),location:document.getElementById('tk-loc').value.trim(),implant:document.getElementById('tk-bone-val')?.value||'',note:document.getElementById('tk-note').value.trim()};
    if(!d.date||!d.name){this.toast('請填入日期和姓名');return;}
    this._savingTrack = true;
    const btn=this._lockSaveBtn('modal-track');
    try{
      await SHEETS.addTrack(d);
      this.closeModal('modal-track');
      this.toast('✅ 已儲存');
      this.loadTrack();
      // Clear form fields for next entry
      document.getElementById('tk-mrn').value='';
      if(document.getElementById('tk-clinicid')) document.getElementById('tk-clinicid').value='';
      document.getElementById('tk-name').value='';
      document.getElementById('tk-loc').value='';
      document.getElementById('tk-note').value='';
      if(document.getElementById('tk-bone-val')) document.getElementById('tk-bone-val').value='';
      if(document.getElementById('tk-opname')) document.getElementById('tk-opname').value='';
      document.getElementById('tk-type-val').value='Joint';
      document.querySelectorAll('#modal-track .chip:not(.area)').forEach(c=>{c.classList.remove('on');if(c.textContent.trim()==='Joint')c.classList.add('on');});
      this._initBoneWrap('tk-bone-wrap','tk-bone-val','Joint','');
      document.querySelectorAll('#modal-track .chip.area').forEach(c=>{c.classList.toggle('on',c.textContent.trim()==='中正');});
      document.getElementById('tk-area-val').value='中正';
      if(document.getElementById('tk-clinicid-wrap')) document.getElementById('tk-clinicid-wrap').style.display='none';
    }
    catch(e){this.toast('❌ '+e.message);}
    finally{this._savingTrack = false; this._unlockSaveBtn(btn);}
  },
  async saveMat() {
    if(this._savingMat) return; this._savingMat=true;
    const btn=this._lockSaveBtn('modal-mat');
    const d={date:document.getElementById('m-date').value.replace(/-/g,'/'),brand:document.getElementById('m-brand').value.trim(),product:document.getElementById('m-product').value.trim(),qty:document.getElementById('m-qty').value,price:document.getElementById('m-price').value};
    if(!d.date||!d.product){this.toast('請填入日期和產品');this._unlockSaveBtn(btn);this._savingMat=false;return;}
    try{await SHEETS.addMat(d);this.closeModal('modal-mat');this.toast('✅ 已儲存');this.loadMatRec();}
    catch(e){this.toast('❌ '+e.message);}
    finally{this._savingMat=false; this._unlockSaveBtn(btn);}
  },
  async saveCode() {
    if(this._savingCode) return; this._savingCode=true;
    const btn=this._lockSaveBtn('modal-code');
    const d={date:document.getElementById('c-date').value.replace(/-/g,'/'),name:document.getElementById('c-name').value.trim(),code:document.getElementById('c-code').value.trim(),price:document.getElementById('c-price').value,qty:document.getElementById('c-qty').value,area:document.getElementById('c-area').value};
    if(!d.date||!d.code){this.toast('請填入日期和代碼');this._unlockSaveBtn(btn);this._savingCode=false;return;}
    try{
      const opCodes = await SHEETS.loadOpCodes();
      const match = opCodes.find(r=>r.code===d.code) || opCodes.find(r=>r.code===d.code.replace('*',''));
      d.type = match?.type||'';
      await SHEETS.addCode(d);this.closeModal('modal-code');this.toast('✅ 已儲存');this.loadCodeRec();
    }
    catch(e){this.toast('❌ '+e.message);}
    finally{this._savingCode=false; this._unlockSaveBtn(btn);}
  },
  // 一次性工具：回填舊代碼紀錄的類型欄位（G欄）
  async backfillCodeRecTypes() {
    const [opCodes, recs] = await Promise.all([SHEETS.loadOpCodes(), SHEETS.read(SHEETS.T.codeRec,'A2:H500')]);
    const typeMap = {};
    opCodes.forEach(r => { if(r.code) typeMap[r.code] = r.type||''; });
    let updated = 0;
    for(let i=0;i<recs.length;i++){
      const row=recs[i]; if(!row[0]) continue;
      if(row[6]) continue; // already has type
      const code=(row[3]||'').trim();
      const t = typeMap[code] || typeMap[code.replace('*','')] || '';
      if(!t) continue;
      await SHEETS.put(SHEETS.T.codeRec+'!G'+(i+2), [[t]]);
      updated++;
    }
    localStorage.removeItem('ortho_codeRec2');
    this.toast(`✅ 已回填 ${updated} 筆類型`);
  },
  async saveCli() {
    if(this._savingCli) return; this._savingCli=true;
    const btn=this._lockSaveBtn('modal-cli');
    const d={date:document.getElementById('cl-date').value.replace(/-/g,'/'),product:document.getElementById('cl-product').value,price:document.getElementById('cl-price').value,qty:document.getElementById('cl-qty').value};
    if(!d.date||!d.product){this.toast('請填入日期和產品');this._unlockSaveBtn(btn);this._savingCli=false;return;}
    try{await SHEETS.addClinic(d);this.closeModal('modal-cli');this.toast('✅ 已儲存');this.loadClinic();}
    catch(e){this.toast('❌ '+e.message);}
    finally{this._savingCli=false; this._unlockSaveBtn(btn);}
  },


  // ── Edit modal area/type chips ──
  editSelectArea(el, v, pfx) {
    const wrap = el.closest('.chip-row');
    wrap.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
    el.classList.add('on');
    document.getElementById(pfx+'-area-val').value = v;
    const cidWrap = document.getElementById(pfx+'-clinicid-wrap');
    if(cidWrap) cidWrap.style.display = (v==='右昌'||v==='診所') ? '' : 'none';
    if(v!=='右昌'&&v!=='診所') { const f=document.getElementById(pfx+'-clinicid'); if(f) f.value=''; }
  },
  editSelectType(el, type, pfx) {
    const wrap = el.closest('.chip-row');
    wrap.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
    el.classList.add('on');
    document.getElementById(pfx+'-type-val').value = type;
    // For edit-sx/et also update bone/opname dropdowns
    if(pfx==='es') {
      const names = (SHEETS.opCats||[]).filter(c=>c.type.trim()===type).map(c=>c.name);
      const sel=document.getElementById('es-opname-sel');
      if(sel) sel.innerHTML='<option value="">▾ 選</option>'+names.map(n=>`<option value="${n}">${n}</option>`).join('');
      document.getElementById('es-opname').value='';
      APP.initEsBoneChips(type, '');
    } else if(pfx==='et') {
      const etNames2=(SHEETS.opCats||[]).filter(c=>c.type.trim()===type).map(c=>c.name);
      const etSel2=document.getElementById('et-opname-sel');
      if(etSel2) etSel2.innerHTML='<option value="">▾ 選</option>'+etNames2.map(n=>`<option value="${n}">${n}</option>`).join('');
      if(document.getElementById('et-opname')) document.getElementById('et-opname').value='';
      APP.initEtBoneChips(type, '');
    } else if(pfx==='tk') {
      const tkNames=(SHEETS.opCats||[]).filter(c=>c.type.trim()===type).map(c=>c.name);
      const tkSel=document.getElementById('tk-opname-sel');
      if(tkSel) tkSel.innerHTML='<option value="">▾ 選</option>'+tkNames.map(n=>`<option value="${n}">${n}</option>`).join('');
      if(document.getElementById('tk-opname')) document.getElementById('tk-opname').value='';
      APP.initTkBoneChips(type, '');
    }
  },
  // ── Bone chip state ──
  _boneState: {},
  _getBoneMap(wrapId) {
    if (!this._boneState[wrapId]) this._boneState[wrapId] = new Map();
    return this._boneState[wrapId];
  },
  _matchScanImplants(implants, products, area) {
    const normalize = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    const catalog = products.filter(c => c.brand && c.product && (!c.hospital || c.hospital === area));
    const selections = new Map();
    for (const implant of Array.isArray(implants) ? implants : []) {
      if (typeof implant !== 'string') continue;
      const text = implant.normalize('NFKC').trim().replace(/^[*;:,\s]+/, '');
      const quantity = text.match(/^(.+?)\s*(?:[×*]|\s+x)\s*(\d+)$/i);
      const name = normalize(quantity ? quantity[1] : text);
      const qty = quantity ? Number(quantity[2]) : 1;
      if (!name || !Number.isSafeInteger(qty) || qty < 1) continue;
      const findCandidates = label => {
        const qualified = catalog.filter(c => normalize(c.brand + ' ' + c.product) === label);
        return qualified.length ? qualified : catalog.filter(c =>
          [c.product, c.surgRecord, c.abbrev].some(value => normalize(value) === label));
      };
      let candidates = findCandidates(name);
      // The schedule can include a volume unit omitted by the catalog.
      if (!candidates.length && /\d\s*cc$/.test(name)) {
        const withoutUnit = name.replace(/\s*cc$/, '');
        candidates = findCandidates(withoutUnit);
        if (!candidates.length) candidates = findCandidates(withoutUnit.replace(/\s+(?=\d+(?:\.\d+)?$)/, ''));
      }
      const distinct = new Map();
      for (const c of candidates) {
        const key = JSON.stringify([c.brand, c.product]);
        const prior = distinct.get(key);
        if (!prior || (c.hospital === area && !prior.hospital)) distinct.set(key, c);
      }
      if (distinct.size !== 1) continue;
      const [[key, product]] = distinct;
      const current = selections.get(key);
      selections.set(key, { ...product, qty: qty + (current?.qty || 0) });
    }
    const rank = item => {
      if (String(item.type || '').trim() === '生長因子') return 2;
      if (/[氣气汽]化棒/.test(item.product)) return 1;
      return 0;
    };
    return [...selections.values()].sort((a, b) => rank(a) - rank(b));
  },
  _formatScanImplants(selections, products) {
    return selections.map(item => {
      const label = String(item.surgRecord || '').trim() || this._implantLabel(item, products);
      return label + (item.qty > 1 ? '*' + item.qty : '');
    }).join(' , ');
  },
  _implantLabel(item, products) {
    return products.some(c => c.product === item.product && c.brand !== item.brand)
      ? item.brand + ' ' + item.product : item.product;
  },
  _parseImplantToSelections(implant, boneCats) {
    if (!implant) return [];
    return implant.split(' , ').map(s=>s.trim()).filter(Boolean).map(part => {
      const qm = part.match(/^(.+?)\s*[×*](\d+)$/);
      const text = qm ? qm[1].trim() : part;
      const qty  = qm ? parseInt(qm[2]) : 1;
      const byBP   = boneCats.find(c=>(c.brand+' '+c.product)===text);
      const byP    = boneCats.find(c=>c.product===text);
      const byB    = boneCats.find(c=>c.brand===text);
      const bySr   = (SHEETS.matProds||[]).find(c=>c.surgRecord===text);
      const byProd = (SHEETS.matProds||[]).find(c=>c.product===text);
      const m = byBP || byP || byB || bySr || byProd;
      if (m) return { brand:m.brand, product:m.product, qty };
      return { brand:'', product:text, qty };
    });
  },
  _getBoneDir(wrapId) {
    if (!this._boneDirState) this._boneDirState = {};
    if (!this._boneDirState[wrapId]) this._boneDirState[wrapId] = new Map();
    return this._boneDirState[wrapId];
  },
  boneChipClick(btn, wrapId, brand, product) {
    const map = this._getBoneMap(wrapId);
    const dir = this._getBoneDir(wrapId);
    const key = brand + '|' + product;
    if (btn._clickTimer) {
      // Double-click: cancel pending single-click, deselect
      clearTimeout(btn._clickTimer);
      btn._clickTimer = null;
      map.delete(key); dir.delete(key);
      btn.classList.remove('on'); btn.querySelector('.bone-qty')?.remove();
      this._updateBoneVal(wrapId);
      return;
    }
    // Single click: cycle 0→1→2→3→2→1→0, show preview immediately
    const cur = map.get(key) || 0;
    const goingDown = dir.get(key) || false;
    let next, nextDown;
    if (cur === 0)           { next = 1; nextDown = false; }
    else if (cur === 3)      { next = 2; nextDown = true; }
    else if (goingDown) {
      if (cur === 1)         { next = 0; nextDown = false; }
      else                   { next = cur - 1; nextDown = true; }
    } else                   { next = cur + 1; nextDown = false; }
    if (next === 0) {
      btn.classList.remove('on'); btn.querySelector('.bone-qty')?.remove();
    } else {
      btn.classList.add('on');
      let q = btn.querySelector('.bone-qty');
      if (!q) { q = document.createElement('span'); q.className='bone-qty'; btn.appendChild(q); }
      q.textContent = next > 1 ? '*'+next : '';
    }
    btn._clickTimer = setTimeout(() => {
      btn._clickTimer = null;
      if (next === 0) { map.delete(key); dir.delete(key); }
      else { map.set(key, next); dir.set(key, nextDown); }
      this._updateBoneVal(wrapId);
    }, 280);
  },
  _updateBoneVal(wrapId) {
    const map = this._getBoneMap(wrapId);
    const allProds = SHEETS.matProds || [];
    const parts = [];
    map.forEach((qty, key) => {
      const sep = key.indexOf('|');
      const brand = key.substring(0, sep), product = key.substring(sep+1);
      const label = brand ? this._implantLabel({ brand, product }, allProds) : product;
      parts.push(qty > 1 ? label+'*'+qty : label);
    });
    const inp = document.getElementById(wrapId.replace('-wrap','-val'));
    if (inp) inp.value = parts.join(' , ');
  },
  _getBoneArea(wrapId) {
    const prefix = wrapId.replace('-bone-wrap', '');
    const el = document.getElementById(prefix + '-area-val');
    return el ? (el.value || '中正') : '中正';
  },
  selectBoneBrand(btn, wrapId) {
    btn.closest('.bone-brand-row').querySelectorAll('.bone-brand-chip').forEach(c=>c.classList.remove('on'));
    btn.classList.add('on');
    const brand = btn.dataset.brand;
    const bwrap = document.getElementById(wrapId);
    const type = bwrap?.dataset.boneType || '';
    const map = this._getBoneMap(wrapId);
    const area = this._getBoneArea(wrapId);
    const boneCats = (SHEETS.boneCats || []).filter(c=>!c.hospital||c.hospital===area);
    const allProds = boneCats.filter(c=>c.type===type && c.brand===brand);
    const products = allProds.filter((c,i)=>allProds.findIndex(p=>p.product===c.product)===i);
    const prodRow = document.getElementById(wrapId+'-prod-row');
    if (!prodRow) return;
    prodRow.innerHTML = products.map(c => {
      const key = c.brand+'|'+c.product;
      const qty = map.get(key) || 0;
      const on = qty > 0 ? ' on' : '';
      const qStr = qty > 1 ? `<span class="bone-qty">*${qty}</span>` : '';
      return `<button type="button" class="chip bone-toggle${on}" data-brand="${c.brand}" data-product="${c.product}" onclick="APP.boneChipClick(this,'${wrapId}','${c.brand.replace(/'/g,"\\'")}','${c.product.replace(/'/g,"\\'")}')">${c.product}${qStr}</button>`;
    }).join('');
  },
  _initBoneWrap(wrapId, valId, type, implant) {
    const bwrap = document.getElementById(wrapId);
    if (!bwrap) return;
    const area = this._getBoneArea(wrapId);
    const boneCats = (SHEETS.boneCats || []).filter(c=>!c.hospital||c.hospital===area);
    const growth = (SHEETS.growthFactors&&SHEETS.growthFactors.length) ? SHEETS.growthFactors : ['漢森柏0.5','PRP 15K','PRP 36K','羊膜22S','瑟若美'];
    const map = this._getBoneMap(wrapId);
    map.clear();
    this._getBoneDir(wrapId).clear();
    if (implant) {
      this._parseImplantToSelections(implant, boneCats).forEach(s => {
        const key = (growth.includes(s.product) ? '' : s.brand) + '|' + s.product;
        map.set(key, s.qty);
      });
    }
    bwrap.dataset.boneType = type;
    const twoLevel = type === 'Trauma' || type === 'Joint';
    let h = '';
    if (twoLevel) {
      const typeBones = boneCats.filter(c=>c.type===type);
      const brands = [...new Set(typeBones.map(c=>c.brand))];
      const defBrand = type==='Trauma' ? 'AO' : 'United';
      const editingTrauma = type === 'Trauma' && (wrapId === 'es-bone-wrap' || wrapId === 'et-bone-wrap');
      const startBrand = editingTrauma
        ? (typeBones.find(c => map.has(c.brand + '|' + c.product))?.brand || '')
        : (brands.includes(defBrand) ? defBrand : (brands[0] || ''));
      if (brands.length) {
        h += `<div class="bone-section">廠牌</div><div class="chip-row wrap bone-brand-row" style="margin-top:6px">`;
        brands.forEach(b => {
          h += `<button type="button" class="chip bone-brand-chip${b===startBrand?' on':''}" data-brand="${b}" onclick="APP.selectBoneBrand(this,'${wrapId}')">${b}</button>`;
        });
        h += `</div>`;
        const allStartProds = typeBones.filter(c=>c.brand===startBrand);
        const prods = allStartProds.filter((c,i)=>allStartProds.findIndex(p=>p.product===c.product)===i);
        h += `<div class="bone-section" style="margin-top:8px">產品</div>`;
        h += `<div class="chip-row wrap" style="margin-top:6px" id="${wrapId}-prod-row">`;
        prods.forEach(c => {
          const key=c.brand+'|'+c.product, qty=map.get(key)||0, on=qty>0?' on':'';
          const qStr=qty>1?`<span class="bone-qty">*${qty}</span>`:'';
          h += `<button type="button" class="chip bone-toggle${on}" data-brand="${c.brand}" data-product="${c.product}" onclick="APP.boneChipClick(this,'${wrapId}','${c.brand.replace(/'/g,"\\'")}','${c.product.replace(/'/g,"\\'")}')">${c.product}${qStr}</button>`;
        });
        h += `</div>`;
      }
    } else {
      const prods = boneCats.filter(c=>c.type===type);
      if (prods.length) {
        h += `<div class="chip-row wrap" style="margin-top:6px">`;
        const uniqueProds = prods.filter((c,i)=>prods.findIndex(p=>p.product===c.product)===i);
        uniqueProds.forEach(c => {
          const key=c.brand+'|'+c.product, qty=map.get(key)||0, on=qty>0?' on':'';
          const qStr=qty>1?`<span class="bone-qty">*${qty}</span>`:'';

          h += `<button type="button" class="chip bone-toggle${on}" data-brand="${c.brand}" data-product="${c.product}" onclick="APP.boneChipClick(this,'${wrapId}','${c.brand.replace(/'/g,"\\'")}','${c.product.replace(/'/g,"\\'")}')">${c.product}${qStr}</button>`;
        });
        h += `</div>`;
      }
    }
    h += `<div class="bone-section" style="margin-top:10px">生長因子</div><div class="chip-row wrap" style="margin-top:6px">`;
    growth.forEach(b => {
      const key='|'+b, qty=map.get(key)||0, on=qty>0?' on':'';
      const qStr=qty>1?`<span class="bone-qty">*${qty}</span>`:'';
      h += `<button type="button" class="chip bone-toggle${on}" data-brand="" data-product="${b}" onclick="APP.boneChipClick(this,'${wrapId}','','${b.replace(/'/g,"\\'")}')">${b}${qStr}</button>`;
    });
    h += `</div>`;
    bwrap.innerHTML = h;
    this._updateBoneVal(wrapId);
  },
  initEsBoneChips(type, implant) { this._initBoneWrap('es-bone-wrap','es-bone-val', type, implant); },
  initEtBoneChips(type, implant) { this._initBoneWrap('et-bone-wrap','et-bone-val', type, implant); },


  initTkBoneChips(type, implant) { this._initBoneWrap('tk-bone-wrap','tk-bone-val', type, implant); },

  // New track area/type chips
  tkSelectArea(el, v) {
    el.closest('.chip-row').querySelectorAll('.chip').forEach(c=>c.classList.remove('on'));
    el.classList.add('on');
    document.getElementById('tk-area-val').value = v;
    const cidWrap = document.getElementById('tk-clinicid-wrap');
    if(cidWrap) cidWrap.style.display = (v==='診所') ? '' : 'none';
    if(v!=='診所') { const f=document.getElementById('tk-clinicid'); if(f) f.value=''; }
  },
  tkSelectType(el, type) {
    el.closest('.chip-row').querySelectorAll('.chip').forEach(c=>c.classList.remove('on'));
    el.classList.add('on');
    document.getElementById('tk-type-val').value = type;
    // Update opname select
    const tkDl2 = document.getElementById('tk-opname-list');
    if(tkDl2) {
      const names = (SHEETS.opCats||[]).filter(c=>c.type.trim()===type).map(c=>c.name);
      tkDl2.innerHTML = names.map(n=>`<option value="${n}">`).join('');
    }
    if(document.getElementById('tk-opname')) document.getElementById('tk-opname').value='';
    APP.initTkBoneChips(type, '');
  },
  // Surgery modal chips
  selectArea(el,v){
    el.closest('.chip-row').querySelectorAll('.chip').forEach(c=>c.classList.remove('on'));
    el.classList.add('on');
    document.getElementById('s-area-val').value=v;
    const wrap=document.getElementById('s-clinicid-wrap');
    if(wrap) wrap.style.display = v==='右昌' ? '' : 'none';
    if(v!=='右昌') { const f=document.getElementById('s-clinicid'); if(f) f.value=''; }
    const type = document.getElementById('s-type-val')?.value || '';
    if(type) this._initBoneWrap('s-bone-wrap','s-bone-val',type, document.getElementById('s-bone-val')?.value||'');
  },
  selectType(el,type){
    el.closest('.chip-row').querySelectorAll('.chip').forEach(c=>c.classList.remove('on'));el.classList.add('on');
    document.getElementById('s-type-val').value=type;
    this.updateOpDropdowns(type);
  },
  updateOpDropdowns(type){
    const names=(SHEETS.opCats||[]).filter(c=>c.type.trim()===type).map(c=>c.name);
    const sel=document.getElementById('s-opname-sel');
    if(sel) sel.innerHTML='<option value="">▾ 選</option>'+names.map(n=>`<option value="${n}">${n}</option>`).join('');
    document.getElementById('s-opname').value='';
    this._initBoneWrap('s-bone-wrap','s-bone-val', type, '');
  },

  openModal(id, skipDateReset){
    const el = document.getElementById(id);
    if(!el) { console.error('Modal not found:', id); return; }
    el.classList.add('open');
    // Only reset dates for NEW record modals, not edit modals
    if(!skipDateReset && !id.startsWith('modal-edit-')) {
      document.querySelectorAll(`#${id} input[type="date"]`).forEach(el=>el.value=this.todayISO());
    }
  },
  closeModal(id){
    document.getElementById(id).classList.remove('open');
    if (id === 'modal-op') this._scanEditIdx = null;
    // 若詳細卡片是從搜尋開啟的，關閉後自動重開搜尋
    if(id==='modal-detail' && this._detailFromSearch) {
      this._detailFromSearch = false;
      document.getElementById('modal-search').classList.add('open');
    }
  },

  toastUndo(msg, undoFn) {
    this._undoFn = undoFn;
    clearTimeout(this._undoTimer);
    const el = document.getElementById('toast-undo');
    el.querySelector('.tu-msg').textContent = msg;
    el.classList.add('show');
    this._undoTimer = setTimeout(() => { el.classList.remove('show'); this._undoFn = null; }, 4000);
  },
  async doUndo() {
    clearTimeout(this._undoTimer);
    document.getElementById('toast-undo').classList.remove('show');
    if (this._undoFn) { const fn = this._undoFn; this._undoFn = null; try { await fn(); } catch(e) { this.toast('❌ '+e.message); } }
  },
  toast(msg){
    const el=document.getElementById('toast');
    el.textContent=msg; el.classList.add('show');
    setTimeout(()=>el.classList.remove('show'),2600);
  },
};

document.addEventListener('DOMContentLoaded',()=>{
  APP.init();
  if('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(e => console.warn('[SW] register failed:', e));
  }
});
