// ── 전역 상태 (단일 진실 원천: elements 배열) ─────────────────────────────────
let elements = [];
let undoStack = [];
let redoStack = [];
let activeTool = 'pen';
let activeColor = '#000000';
let activeLineWidth = 3;
let isDrawing = false;
let currentElement = null;
const tabId = crypto.randomUUID(); // 탭 고유 ID — 내가 보낸 broadcast 무시용

// ── DOM 참조 ──────────────────────────────────────────────────────────────────
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const stickyLayer = document.getElementById('sticky-layer');
const board = document.getElementById('board');
const colorPicker = document.getElementById('colorPicker');
const lineWidthInput = document.getElementById('lineWidth');
const lineWidthValEl = document.getElementById('lineWidthVal');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');
const clearBtn = document.getElementById('clearBtn');
const themeBtn = document.getElementById('themeBtn');
const toastEl = document.getElementById('toast');

// ── BroadcastChannel (탭 간 실시간 동기화) ───────────────────────────────────
const channel = new BroadcastChannel('whiteboard-sync');

// ── canvas 크기 맞추기 ────────────────────────────────────────────────────────
function resizeCanvas() {
  canvas.width = board.offsetWidth;
  canvas.height = board.offsetHeight;
  renderAll();
}

// ── 렌더링 ────────────────────────────────────────────────────────────────────
function renderAll() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  elements.forEach(el => {
    if (el.type !== 'sticky') drawElement(ctx, el);
  });
  // 드래그 중인 미완성 요소 미리보기
  if (currentElement && currentElement.type !== 'sticky') {
    drawElement(ctx, currentElement);
  }
  renderStickies();
}

function drawElement(c, el) {
  c.save();
  c.strokeStyle = el.color;
  c.fillStyle = el.color;
  c.lineWidth = el.lineWidth;
  c.lineCap = 'round';
  c.lineJoin = 'round';

  switch (el.type) {
    case 'freehand': drawFreehand(c, el); break;
    case 'rect':     drawRect(c, el);     break;
    case 'circle':   drawCircle(c, el);   break;
    case 'line':     drawLine(c, el);     break;
    case 'text':     drawText(c, el);     break;
  }
  c.restore();
}

function drawFreehand(c, el) {
  if (!el.points || el.points.length < 2) return;
  c.beginPath();
  c.moveTo(el.points[0][0], el.points[0][1]);
  for (let i = 1; i < el.points.length; i++) {
    c.lineTo(el.points[i][0], el.points[i][1]);
  }
  c.stroke();
}

function drawRect(c, el) {
  c.beginPath();
  c.strokeRect(el.x, el.y, el.width, el.height);
}

function drawCircle(c, el) {
  const rx = Math.abs(el.width) / 2;
  const ry = Math.abs(el.height) / 2;
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  c.beginPath();
  c.ellipse(cx, cy, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2);
  c.stroke();
}

function drawLine(c, el) {
  c.beginPath();
  c.moveTo(el.x, el.y);
  c.lineTo(el.x2, el.y2);
  c.stroke();
}

function drawText(c, el) {
  const fontSize = el.lineWidth * 5 + 10;
  c.font = `${fontSize}px sans-serif`;
  c.textBaseline = 'top';
  c.fillText(el.text, el.x, el.y);
}

// ── 스티키 노트 DOM 렌더링 ────────────────────────────────────────────────────
function renderStickies() {
  // 없어진 스티키만 제거 (편집 중 DOM 날리지 않기 위해 innerHTML = '' 사용 금지)
  const existingIds = new Set(elements.filter(e => e.type === 'sticky').map(e => e.id));
  [...stickyLayer.children].forEach(div => {
    if (!existingIds.has(div.dataset.id)) div.remove();
  });

  elements.forEach(el => {
    if (el.type !== 'sticky') return;
    const existing = stickyLayer.querySelector(`[data-id="${el.id}"]`);
    if (existing) {
      // 편집 중이면 건드리지 않음
      if (existing.contentEditable !== 'true') {
        existing.style.left = el.x + 'px';
        existing.style.top = el.y + 'px';
        existing.textContent = el.text || '';
      }
    } else {
      stickyLayer.appendChild(createStickyDOM(el));
    }
  });
}

function createStickyDOM(el) {
  const div = document.createElement('div');
  div.className = 'sticky';
  div.dataset.id = el.id;
  div.style.left = el.x + 'px';
  div.style.top = el.y + 'px';
  if (el.width) div.style.width = el.width + 'px';
  if (el.height) div.style.height = el.height + 'px';
  if (el.bgColor) div.style.background = el.bgColor;
  div.textContent = el.text || '';

  // 더블클릭 → 텍스트 편집 모드
  div.addEventListener('dblclick', e => {
    e.stopPropagation();
    div.contentEditable = 'true';
    div.classList.add('editing');
    div.focus();
  });

  div.addEventListener('blur', () => {
    div.contentEditable = 'false';
    div.classList.remove('editing');
    const el2 = elements.find(e => e.id === el.id);
    if (el2 && el2.text !== div.textContent) {
      pushHistory();
      el2.text = div.textContent;
      saveToStorage();
      broadcast('move', el2);
    }
  });

  // 드래그 이동
  let dragging = false;
  let startX, startY, origX, origY;

  div.addEventListener('mousedown', e => {
    if (div.classList.contains('editing')) return;
    e.stopPropagation();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    origX = el.x;
    origY = el.y;

    const onMove = e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      div.style.left = (origX + dx) + 'px';
      div.style.top = (origY + dy) + 'px';
    };

    const onUp = e => {
      if (!dragging) return;
      dragging = false;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const newX = Math.max(0, origX + dx);
      const newY = Math.max(0, origY + dy);
      const el2 = elements.find(e => e.id === el.id);
      if (el2) {
        pushHistory();
        el2.x = newX;
        el2.y = newY;
        saveToStorage();
        broadcast('move', el2);
      }
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  return div;
}

// ── 히스토리 (Undo/Redo) ──────────────────────────────────────────────────────
function pushHistory() {
  undoStack.push(JSON.parse(JSON.stringify(elements)));
  redoStack = [];
  updateToolbarState();
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.parse(JSON.stringify(elements)));
  elements = undoStack.pop();
  renderAll();
  saveToStorage();
  broadcast('sync', elements);
  updateToolbarState();
}

function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.parse(JSON.stringify(elements)));
  elements = redoStack.pop();
  renderAll();
  saveToStorage();
  broadcast('sync', elements);
  updateToolbarState();
}

function updateToolbarState() {
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
}

// ── 드로잉 이벤트 핸들러 ─────────────────────────────────────────────────────
function getPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function newElement(type, x, y) {
  return {
    id: crypto.randomUUID(),
    type,
    x, y,
    width: 0, height: 0,
    x2: x, y2: y,
    points: type === 'freehand' ? [[x, y]] : [],
    color: activeColor,
    lineWidth: activeLineWidth,
    text: '',
    bgColor: '#fef08a',
    createdAt: new Date().toISOString(),
  };
}

function startDraw(e) {
  if (activeTool === 'text')   { handleTextClick(e); return; }
  if (activeTool === 'sticky') { handleStickyClick(e); return; }

  const { x, y } = getPos(e);
  isDrawing = true;
  const type = activeTool === 'pen' ? 'freehand' : activeTool;
  currentElement = newElement(type, x, y);
}

function continueDraw(e) {
  if (!isDrawing || !currentElement) return;
  const { x, y } = getPos(e);

  switch (currentElement.type) {
    case 'freehand':
      currentElement.points.push([x, y]);
      break;
    case 'rect':
    case 'circle':
      currentElement.width  = x - currentElement.x;
      currentElement.height = y - currentElement.y;
      break;
    case 'line':
      currentElement.x2 = x;
      currentElement.y2 = y;
      break;
  }
  renderAll();
}

function endDraw(e) {
  if (!isDrawing || !currentElement) return;
  isDrawing = false;

  // 너무 작은 드로잉은 버림
  const tooSmall =
    (currentElement.type === 'freehand' && currentElement.points.length < 3) ||
    (['rect', 'circle'].includes(currentElement.type) &&
      Math.abs(currentElement.width) < 3 && Math.abs(currentElement.height) < 3) ||
    (currentElement.type === 'line' &&
      Math.hypot(currentElement.x2 - currentElement.x, currentElement.y2 - currentElement.y) < 3);

  if (!tooSmall) {
    pushHistory();
    elements.push(currentElement);
    saveToStorage();
    broadcast('add', currentElement);
  }

  currentElement = null;
  renderAll();
}

// ── 텍스트 도구 ───────────────────────────────────────────────────────────────
function handleTextClick(e) {
  const { x, y } = getPos(e);
  const fontSize = activeLineWidth * 5 + 10;

  const input = document.createElement('input');
  input.type = 'text';
  input.style.cssText = `
    position: fixed;
    left: ${e.clientX}px;
    top: ${e.clientY}px;
    font-size: ${fontSize}px;
    border: 1px dashed #888;
    outline: none;
    background: transparent;
    color: ${activeColor};
    min-width: 120px;
    z-index: 100;
    padding: 2px 4px;
  `;
  document.body.appendChild(input);
  setTimeout(() => input.focus(), 0);

  let committed = false;
  const commit = () => {
    if (committed) return;
    committed = true;
    const text = input.value.trim();
    if (text) {
      const el = newElement('text', x, y);
      el.text = text;
      pushHistory();
      elements.push(el);
      saveToStorage();
      broadcast('add', el);
      renderAll();
    }
    input.remove();
  };

  input.addEventListener('keydown', e => { if (e.key === 'Enter') commit(); });
  input.addEventListener('blur', commit);
}

// ── 스티키 노트 도구 ─────────────────────────────────────────────────────────
function handleStickyClick(e) {
  const { x, y } = getPos(e);
  const el = newElement('sticky', x, y);
  el.width = 160;
  el.height = 100;
  pushHistory();
  elements.push(el);
  renderAll();
  saveToStorage();
  broadcast('add', el);

  // 생성 즉시 편집 모드
  requestAnimationFrame(() => {
    const div = stickyLayer.querySelector(`[data-id="${el.id}"]`);
    if (div) {
      div.contentEditable = 'true';
      div.classList.add('editing');
      div.focus();
    }
  });
}

// ── localStorage 자동 저장 & 복원 ─────────────────────────────────────────────
function saveToStorage() {
  try {
    localStorage.setItem('whiteboard-elements', JSON.stringify(elements));
  } catch {
    showToast('저장 공간이 부족합니다.');
  }
}

function loadFromStorage() {
  const saved = localStorage.getItem('whiteboard-elements');
  if (saved) {
    try { elements = JSON.parse(saved); } catch { elements = []; }
  }
  const theme = localStorage.getItem('whiteboard-theme');
  if (theme) {
    document.documentElement.dataset.theme = theme;
    themeBtn.textContent = theme === 'dark' ? '☀️' : '🌙';
  }
}

// ── BroadcastChannel 동기화 ───────────────────────────────────────────────────
function broadcast(type, payload) {
  channel.postMessage({ type, payload, origin: tabId });
}

channel.onmessage = ({ data }) => {
  if (data.origin === tabId) return; // 내가 보낸 메시지 무시

  switch (data.type) {
    case 'add': {
      if (!elements.find(e => e.id === data.payload.id)) {
        elements.push(data.payload);
      }
      break;
    }
    case 'delete':
      elements = elements.filter(e => e.id !== data.payload);
      break;
    case 'clear':
      elements = [];
      break;
    case 'move': {
      const idx = elements.findIndex(e => e.id === data.payload.id);
      if (idx !== -1) elements[idx] = data.payload;
      else elements.push(data.payload);
      break;
    }
    case 'sync':
      elements = data.payload;
      break;
  }

  renderAll();
  saveToStorage();
};

// ── 토스트 알림 ───────────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3000);
}

// ── 툴바 이벤트 위임 ─────────────────────────────────────────────────────────
document.querySelectorAll('.tool-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeTool = btn.dataset.tool;
    canvas.style.cursor = ['text', 'sticky'].includes(activeTool) ? 'default' : 'crosshair';
  });
});

colorPicker.addEventListener('input', e => { activeColor = e.target.value; });

lineWidthInput.addEventListener('input', e => {
  activeLineWidth = Number(e.target.value);
  lineWidthValEl.textContent = activeLineWidth;
});

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

clearBtn.addEventListener('click', () => {
  if (!elements.length) return;
  if (!confirm('화이트보드를 전체 삭제하시겠습니까?')) return;
  pushHistory();
  elements = [];
  renderAll();
  saveToStorage();
  broadcast('clear', null);
});

themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('whiteboard-theme', next);
  themeBtn.textContent = next === 'dark' ? '☀️' : '🌙';
});

// ── 키보드 단축키 ─────────────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'z') { e.preventDefault(); undo(); }
  if (mod && e.key === 'y') { e.preventDefault(); redo(); }
});

// ── canvas 이벤트 (이벤트 위임: canvas 하나에서만) ────────────────────────────
canvas.addEventListener('mousedown', startDraw);
canvas.addEventListener('mousemove', continueDraw);
canvas.addEventListener('mouseup', endDraw);
canvas.addEventListener('mouseleave', endDraw);

// ── 초기화 ────────────────────────────────────────────────────────────────────
window.addEventListener('resize', resizeCanvas);
loadFromStorage();
resizeCanvas();       // loadFromStorage 이후에 호출해야 복원된 elements를 렌더링
updateToolbarState();
