import React, { useLayoutEffect, useRef, useState } from 'react';
import { Dialog } from './ui.jsx';

function Outline({ headings, active, onJump }) {
  const shallowest = headings.reduce((level, heading) => Math.min(level, heading.level), 6);
  return (
    <nav className="note-reader-toc" aria-label="笔记目录">
      <ol>
        {headings.map((heading, index) => (
          <li key={heading.id} className={`note-reader-toc-level-${heading.level - shallowest + 1}`}>
            <a href={`#${heading.id}`} aria-current={active === heading.id ? 'location' : undefined}
              onClick={event => { event.preventDefault(); onJump(heading.id); }}>
              <span className="note-reader-toc-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <span>{heading.text}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function NoteReader({ title, byline, children, headings, position, outlineOpen, onCloseOutline }) {
  const scroll = useRef(null);
  const article = useRef(null);
  const anchors = useRef(new Map());
  const [active, setActive] = useState(headings[0]?.id);
  const pendingFocus = useRef(0);

  useLayoutEffect(() => {
    scroll.current.scrollTop = position.current;
  }, [position]);

  useLayoutEffect(() => {
    const scroller = scroll.current;
    const byId = new Map([...article.current.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')]
      .map(element => [element.id, element]));
    anchors.current = byId;
    const sections = headings.map(heading => byId.get(heading.id)).filter(Boolean);
    let frame = 0;
    function measure() {
      frame = 0;
      if (!sections.length) { setActive(undefined); return; }
      const travel = scroller.scrollHeight - scroller.clientHeight;
      if (travel > 0 && scroller.scrollTop >= travel - 2) {
        setActive(sections[sections.length - 1].id);
        return;
      }
      const threshold = scroller.getBoundingClientRect().top + 74;
      let start = 0, end = sections.length;
      while (start < end) {
        const middle = Math.floor((start + end) / 2);
        if (sections[middle].getBoundingClientRect().top <= threshold) start = middle + 1;
        else end = middle;
      }
      setActive(sections[Math.max(0, start - 1)].id);
    }
    function onScroll() {
      position.current = scroller.scrollTop;
      schedule();
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(article.current);
    resize.observe(scroller);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onScroll);
      resize.disconnect();
      cancelAnimationFrame(pendingFocus.current);
    };
  }, [headings, position]);

  function jump(id) {
    const heading = anchors.current.get(id);
    if (!heading) return;
    const scroller = scroll.current;
    scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 25;
    position.current = scroller.scrollTop;
    if (outlineOpen) {
      onCloseOutline();
      // Let the directory dialog restore its trigger before focusing the chapter.
      pendingFocus.current = requestAnimationFrame(() => heading.focus({ preventScroll: true }));
    } else {
      heading.focus({ preventScroll: true });
    }
  }

  return (
    <div className={`note-reader-layout${headings.length ? ' has-outline' : ''}`}>
      {headings.length > 0 && (
        <aside className="note-reader-sidebar">
          <h3>目录</h3>
          <Outline headings={headings} active={active} onJump={jump} />
        </aside>
      )}
      <div className="note-reader-scroll" ref={scroll} role="region" aria-label="笔记正文" tabIndex={0}>
        <article className="note-reader-article" ref={article}>
          <header>
            <h1 className="note-reader-title">{title.trim() || '未命名笔记'}</h1>
            {byline}
          </header>
          {children}
        </article>
      </div>
      {outlineOpen && headings.length > 0 && (
        <Dialog title="目录" className="note-reader-outline-dialog" onClose={onCloseOutline}>
          <Outline headings={headings} active={active} onJump={jump} />
        </Dialog>
      )}
    </div>
  );
}
