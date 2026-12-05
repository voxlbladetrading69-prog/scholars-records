import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BadgeCheck, Check, Clock, FileText, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { LedgerBackground } from '../components/LedgerBackground.jsx';
import { PhotoSlot } from '../components/PhotoSlot.jsx';
import { ThemeSwitch } from '../components/ThemeSwitch.jsx';
import { useMotionAllowed } from '../lib/theme.js';
import { LandingSections, SECTION_LINKS } from './landing-sections.jsx';
import '../landing.css';

// Fictional sample request for the hero slip. Never real data. Plays once, holds on "Ready for pickup", then the stamp lands.
const SAMPLE_STEPS = ['Pending', 'Processing', 'Ready for Pickup', 'Released'];
const SAMPLE_FINAL_STEP = 2;

const ease = [0.22, 1, 0.36, 1];

/**
 * Steps an index from 0 up to `last` once, every `ms`, unless paused or motion is off.
 * Returns `restingIndex` when motion is not allowed.
 */
function usePlayOnce(last, ms, { paused, allowed, restingIndex }) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!allowed || paused || index >= last) return undefined;
    const timer = setTimeout(() => setIndex((i) => i + 1), ms);
    return () => clearTimeout(timer);
  }, [index, last, ms, paused, allowed]);
  return allowed ? index : restingIndex;
}

function useEntrance(allowed) {
  return (delay = 0) => (allowed
    ? { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, ease, delay } }
    : { initial: false });
}

/** Opens log in, then My requests once the person is signed in (App reads this after login). */
function trackRequest(navigate) {
  try { sessionStorage.setItem('sr_after_login', 'requests'); } catch { /* storage unavailable */ }
  navigate('login');
}

/** Scrolls to a section and moves focus to its heading, without touching the URL hash (the router uses it). */
function jumpTo(event, id) {
  event.preventDefault();
  const section = document.getElementById(id);
  if (!section) return;
  const smooth = document.documentElement.dataset.theme === 'vivid' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  section.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  section.querySelector('h2')?.focus({ preventScroll: true });
}

/** The floating top bar of the public pages. On the News page the section links give way to Home. */
export function LandingNav({ navigate, page = 'landing' }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <header className={`landing-nav${scrolled ? ' is-scrolled' : ''}`}>
      <a className="landing-brand" href="/">
        <span className="wordmark-mark" aria-hidden="true">SR</span>
        <span>Scholars Records</span>
      </a>
      <nav className="landing-links" aria-label={page === 'landing' ? 'On this page' : 'Main'}>
        {page === 'landing'
          ? SECTION_LINKS.map((link) => <a key={link.id} href={`#${link.id}`} onClick={(event) => jumpTo(event, link.id)}>{link.label}</a>)
          : <a href="/">Home</a>}
        <a href="#/news" aria-current={page === 'news' ? 'page' : undefined}>News</a>
      </nav>
      <div className="landing-nav-actions">
        <ThemeSwitch compact />
        <button type="button" className="btn-ghost" onClick={() => navigate('login')}>
          <LogIn aria-hidden="true" /> Log in
        </button>
        <button type="button" className="btn-primary" onClick={() => navigate('register')}>
          Create account
        </button>
      </div>
    </header>
  );
}

export function RequestSlip({ paused = false, allowed = false }) {
  const current = usePlayOnce(SAMPLE_FINAL_STEP, 1500, { paused, allowed, restingIndex: SAMPLE_FINAL_STEP });
  const stamped = current >= SAMPLE_FINAL_STEP;
  return (
    <div className="slip">
      <div className="slip-head">
        <span className="slip-icon"><FileText aria-hidden="true" /></span>
        <div>
          <strong>Transcript of Records</strong>
          <span>Sample request FR-0142</span>
        </div>
      </div>
      <ol className="slip-steps" aria-label="Sample request progress">
        {SAMPLE_STEPS.map((label, i) => {
          const state = i < current ? 'done' : i === current ? 'active' : 'todo';
          return (
            <li key={label} className={`is-${state}`}>
              <span className="slip-dot">{state === 'done' ? <Check aria-hidden="true" /> : null}</span>
              <span>{label}</span>
              <span className="sr-only">{state === 'done' ? ' (done)' : state === 'active' ? ' (current step)' : ''}</span>
            </li>
          );
        })}
      </ol>
      <AnimatePresence>
        {stamped && (
          <motion.span
            className="slip-stamp"
            aria-hidden="true"
            initial={allowed ? { opacity: 0, scale: 1.9, rotate: -16 } : false}
            animate={{ opacity: 1, scale: 1, rotate: -8 }}
            transition={{ duration: 0.32, ease: [0.3, 1.5, 0.5, 1], delay: 0.35 }}
          >
            Ready for Pickup
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

function HeroVisual({ paused, allowed }) {
  return (
    <div className="hero-visual">
      <motion.div {...(allowed ? { initial: { opacity: 0, scale: 0.97 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.9, ease, delay: 0.1 } } : {})}>
        <PhotoSlot name="hero" className="hero-photo" />
      </motion.div>
      <motion.div
        className="hero-slip"
        {...(allowed ? { initial: { opacity: 0, y: 40, rotate: 3 }, animate: { opacity: 1, y: 0, rotate: -1.5 }, transition: { duration: 0.8, ease, delay: 0.45 } } : {})}
      >
        <RequestSlip paused={paused} allowed={allowed} />
      </motion.div>
    </div>
  );
}

export function Landing({ navigate }) {
  const allowed = useMotionAllowed();
  const [paused, setPaused] = useState(false);
  const enter = useEntrance(allowed);
  // Anything moving in the hero stops while the pointer or keyboard focus is inside it.
  const pauseHandlers = {
    onMouseEnter: () => setPaused(true),
    onMouseLeave: () => setPaused(false),
    onFocus: () => setPaused(true),
    onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false); },
  };
  return (
    <div className="landing-page">
      <LedgerBackground />
      <a className="skip-link" href="#main">Skip to content</a>
      <LandingNav navigate={navigate} />

      <main id="main">
        <section className="hero" aria-labelledby="hero-title" {...pauseHandlers}>
          <div className="hero-copy">
            <motion.h1 id="hero-title" {...enter(0)}>
              Request your transcript online and know when it’s ready.
            </motion.h1>
            <motion.p className="hero-lead" {...enter(0.08)}>
              For alumni and graduating students. Verify your record with the Registrar / Alumni Office once, then request a Transcript of Records or Certificate of Graduation and follow it until it’s ready for pickup.
            </motion.p>
            <motion.div className="hero-ctas" {...enter(0.16)}>
              <button type="button" className="btn-primary btn-lg" onClick={() => navigate('register')}>
                <UserPlus aria-hidden="true" /> Create account
              </button>
              <button type="button" className="btn-ghost btn-lg" onClick={() => navigate('login')}>
                <LogIn aria-hidden="true" /> Log in
              </button>
            </motion.div>
            <motion.p className="hero-track" {...enter(0.2)}>
              Already sent a request?{' '}
              <a href="#/login" onClick={(event) => { event.preventDefault(); trackRequest(navigate); }}>Log in to track it</a>
            </motion.p>
            <motion.ul className="hero-trust" {...enter(0.24)}>
              <li><ShieldCheck aria-hidden="true" /> Private by design</li>
              <li><BadgeCheck aria-hidden="true" /> Three ways to verify</li>
              <li><Clock aria-hidden="true" /> Track every request</li>
            </motion.ul>
          </div>
          <HeroVisual paused={paused} allowed={allowed} />
        </section>
        <LandingSections navigate={navigate} />
      </main>

      <LandingFooter />
    </div>
  );
}

export function LandingFooter() {
  return (
    <footer className="landing-footer">
      <p>No public alumni directory. Your record is visible only to you and authorized Staff.</p>
      <p><a href="/privacy">Privacy notice and terms of use</a></p>
      <p className="photo-credit">Photos: CIT University, used with permission.</p>
    </footer>
  );
}
