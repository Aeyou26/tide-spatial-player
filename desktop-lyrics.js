'use strict';

const bridge = window.tideDesktopLyricsOverlay;
const $ = id => document.getElementById(id);
const lines = $('lyric-lines');
const slider = $('opacity');
const currentLine = $('current');
let pointer = null;
let moveFrame = 0;
let layoutFrame = 0;
let mode = 'bottom';
let fontSize = 34;
let inlineLimit = 0;
let maxCrossSize = Infinity;
let lastSize;

function backdrop(value) {
  document.documentElement.style.setProperty('--backplate-opacity',value/100);
}

function layout() {
  if (layoutFrame) return;
  layoutFrame=requestAnimationFrame(() => {
    layoutFrame=0;
    if (!inlineLimit) return;
    const vertical=mode==='side';
    const gutter=12;
    function measure(size) {
      lines.style.setProperty('--lyric-font-size',size+'px');
      const bounds=lines.getBoundingClientRect();
      return Math.ceil(vertical ? bounds.width : bounds.height)+gutter;
    }
    lines.style.setProperty('--lyric-inline-limit',Math.max(1,inlineLimit-gutter)+'px');
    const comfortableSize=Math.min(maxCrossSize,350);
    if (measure(fontSize)>comfortableSize) {
      // Keep the full cue readable within the display when wrapping alone needs too much space.
      const minimumSize=Math.min(fontSize,18);
      const readableSize=measure(minimumSize);
      const limit=Math.min(maxCrossSize,Math.max(comfortableSize,readableSize));
      let low=readableSize>limit ? 6 : minimumSize;
      let high=fontSize-1;
      while (low<high) {
        const middle=Math.ceil((low+high)/2);
        if (measure(middle)>limit) high=middle-1;
        else low=middle;
      }
      measure(low);
    }
    const bounds=lines.getBoundingClientRect();
    const width=Math.ceil(bounds.width)+gutter;
    const height=Math.ceil(bounds.height)+gutter;
    if (lastSize?.mode===mode && lastSize.width===width && lastSize.height===height) return;
    lastSize={mode,width,height};
    bridge.size(mode,width,height);
  });
}

if (bridge) {
  bridge.onState(next => {
    document.body.classList.toggle('locked',next.locked);
    mode=next.mode;
    fontSize=next.fontSize;
    inlineLimit=mode==='side' ? next.maxHeight : next.maxWidth;
    maxCrossSize=mode==='side' ? next.maxWidth : next.maxHeight;
    document.body.dataset.mode=mode;
    slider.value=String(Math.round(next.opacity*100));
    backdrop(Number(slider.value));
    layout();
  });
  bridge.onCurrent(({current,title}) => {
    currentLine.textContent=current || title || '等待播放';
    layout();
  });
  window.addEventListener('resize',layout);
  document.fonts.ready.then(layout);
  $('lock').addEventListener('click',() => bridge.lock());
  $('close').addEventListener('click',() => bridge.close());
  slider.addEventListener('input',() => {
    const value=Number(slider.value);
    backdrop(value);
    bridge.opacity(value/100);
  });
  lines.addEventListener('pointerdown',event => {
    if (!event.isPrimary || event.button!==0 || document.body.classList.contains('locked')) return;
    pointer=event.pointerId;
    lines.setPointerCapture(pointer);
    lines.classList.add('moving');
    bridge.drag('start');
  });
  lines.addEventListener('pointermove',event => {
    if (event.pointerId!==pointer || moveFrame) return;
    moveFrame=requestAnimationFrame(() => {
      moveFrame=0;
      bridge.drag('move');
    });
  });
  function endDrag(event) {
    if (event.pointerId!==pointer) return;
    pointer=null;
    cancelAnimationFrame(moveFrame);
    moveFrame=0;
    lines.classList.remove('moving');
    bridge.drag('end');
  }
  lines.addEventListener('pointerup',endDrag);
  lines.addEventListener('pointercancel',endDrag);
  lines.addEventListener('lostpointercapture',endDrag);
  bridge.ready();
}
