/**
 * Light visual effects of the site (src/styles/effects.css), loaded once per page by the header.
 * Everything is optional: without JavaScript, or with reduced motion, the pages are shown as they
 * are. Nothing here changes the content; it only sets classes, data attributes and coordinates.
 *
 * - Pointer halo (`.sm-spotlight` and Starlight's link cards): the pointer position, relative to
 *   each card near the screen, in `--mx` / `--my`. Ignored for touch and with reduced motion.
 * - Splash pages: `data-sm-top` on <html> while the page is scrolled to the very top (see-through
 *   header), and blocks below the fold that rise into place when they enter the screen.
 */

const SPOTLIGHT = '.sm-spotlight, .sl-link-card';
/* Grids whose cards come in one after the other. */
const GRIDS = '.feature-grid, .card-grid, .plans';

const root = document.documentElement;
const isSplash = root.hasAttribute('data-has-hero');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function headerState() {
  const update = () => root.toggleAttribute('data-sm-top', window.scrollY <= 8);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

function spotlight() {
  let frame = 0;
  let x = -1e4;
  let y = -1e4;
  const update = () => {
    frame = 0;
    const height = window.innerHeight;
    for (const card of document.querySelectorAll<HTMLElement>(SPOTLIGHT)) {
      const box = card.getBoundingClientRect();
      if (box.bottom < -100 || box.top > height + 100) continue;
      card.style.setProperty('--mx', `${x - box.left}px`);
      card.style.setProperty('--my', `${y - box.top}px`);
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  window.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType === 'touch') return;
      x = event.clientX;
      y = event.clientY;
      schedule();
    },
    { passive: true },
  );
  window.addEventListener('scroll', () => x > -1e3 && schedule(), { passive: true });
}

function reveal() {
  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-in');
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
  );
  const watch = (element: Element, delay = 0) => {
    // Already on screen (top of the page, or reached through an anchor): left as it is.
    if (!(element instanceof HTMLElement) || element.getBoundingClientRect().top < window.innerHeight) return;
    element.classList.add('sm-reveal');
    if (delay) element.style.setProperty('--d', `${delay}ms`);
    observer.observe(element);
  };
  const watchBlock = (block: Element) => {
    if (block.matches(GRIDS)) [...block.children].forEach((card, index) => watch(card, Math.min(index, 4) * 70));
    else watch(block);
  };
  for (const section of document.querySelectorAll('.sm-section')) {
    for (const block of section.children) watchBlock(block);
  }
  document.querySelectorAll('.stack-strip, .cta').forEach((block) => watch(block));
}

if (isSplash) headerState();
if (!reducedMotion) {
  spotlight();
  if (isSplash) reveal();
}
