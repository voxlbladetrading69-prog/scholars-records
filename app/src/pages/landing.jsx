import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, BadgeCheck, CalendarCheck, Check, Clock, FileText, LogIn, ShieldCheck } from 'lucide-react';
import { LedgerBackground } from '../components/LedgerBackground.jsx';
import { PhotoSlot } from '../components/PhotoSlot.jsx';
import { ThemeSwitch } from '../components/ThemeSwitch.jsx';
import { useMotionAllowed } from '../lib/theme.js';
import '../landing.css';

// The hero word plays through once and settles back on the first word.
const ROTATING_WORDS = ['verified.', 'requested.', 'tracked.', 'ready for pickup.'];
// Fictional sample request for the hero card. Never real data. Plays once and holds on "Ready for pickup".
const SAMPLE_STEPS = ['Submitted', 'Processing', 'Ready for pickup', 'Picked up'];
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

function LandingNav({ navigate }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <header className={`landing-nav${scrolled ? ' is-scrolled' : ''}`}>
      <a className="landing-brand" href="/" aria-label="Scholars Records home">
        <span className="wordmark-mark" aria-hidden="true">SR</span>
        <span>Scholars Records</span>
      </a>
      <div className="landing-nav-actions">
        <ThemeSwitch compact />
        <button type="button" className="btn-ghost" onClick={() => navigate('login')}>
          <LogIn aria-hidden="true" /> Log in
        </button>
        <button type="button" className="btn-primary" onClick={() => navigate('register')}>
          Create account <ArrowRight aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

function RotatingWord({ paused, allowed }) {
  // Index runs 0..length; the final step wraps back to the first word, where it stays.
  const step = usePlayOnce(ROTATING_WORDS.length, 2600, { paused, allowed, restingIndex: 0 });
  const word = ROTATING_WORDS[step % ROTATING_WORDS.length];
  return (
    <span className="rotating-word">
      {/* Screen readers get one stable sentence instead of a changing word. */}
      <span className="sr-only">verified, requested and tracked online.</span>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.em
          key={word + step}
          aria-hidden="true"
          initial={allowed ? { opacity: 0, y: '0.4em', filter: 'blur(6px)' } : false}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: '-0.35em', filter: 'blur(4px)', transition: { duration: 0.25, ease: 'easeIn' } }}
          transition={{ duration: 0.4, ease, delay: 0.05 }}
        >
          {word}
        </motion.em>
      </AnimatePresence>
    </span>
  );
}

function SampleTrackerCard({ paused, allowed }) {
  const current = usePlayOnce(SAMPLE_FINAL_STEP, 2000, { paused, allowed, restingIndex: SAMPLE_FINAL_STEP });
  return (
    <div className="float-card tracker-card">
      <div className="tracker-head">
        <span className="tracker-icon"><FileText aria-hidden="true" /></span>
        <div>
          <strong>Transcript of Records</strong>
          <span>Sample request · FR-0142</span>
        </div>
      </div>
      <ol className="tracker-steps">
        {SAMPLE_STEPS.map((label, i) => {
          const state = i < current ? 'done' : i === current ? 'active' : 'todo';
          return (
            <li key={label} className={`is-${state}`}>
              <span className="tracker-dot">{state === 'done' ? <Check aria-hidden="true" /> : null}</span>
              <span>{label}</span>
            </li>
          );
        })}
      </ol>
      <div className="tracker-bar">
        <motion.span initial={false} animate={{ width: `${((current + 1) / SAMPLE_STEPS.length) * 100}%` }} transition={{ duration: allowed ? 0.6 : 0, ease }} />
      </div>
    </div>
  );
}

function HeroVisual({ paused, allowed }) {
  const enter = useEntrance(allowed);
  // Floating cards bob for three cycles, then rest. Paused on hover or focus.
  const bob = (amount, duration, delay = 0) => (allowed && !paused ? {
    animate: { y: [0, -amount, 0] },
    transition: { duration, repeat: 2, ease: 'easeInOut', delay },
  } : { animate: { y: 0 } });
  return (
    <motion.div className="hero-visual" {...(allowed ? { initial: { opacity: 0, scale: 0.97 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.9, ease, delay: 0.15 } } : {})}>
      <PhotoSlot name="hero" className="hero-photo" />
      <motion.div className="hero-float hero-float-tracker" {...enter(0.55)}>
        <motion.div {...bob(8, 6)}><SampleTrackerCard paused={paused} allowed={allowed} /></motion.div>
      </motion.div>
      <motion.div className="hero-float hero-float-verified" {...enter(0.75)}>
        <motion.div className="float-card verified-card" {...bob(6, 5, 0.8)}>
          <span className="verified-seal"><BadgeCheck aria-hidden="true" /></span>
          <div><strong>Record verified</strong><span>Features unlocked</span></div>
        </motion.div>
      </motion.div>
      <motion.div className="hero-float hero-float-date" {...enter(0.95)}>
        <motion.div className="float-chip" {...bob(5, 4.5, 1.6)}>
          <CalendarCheck aria-hidden="true" /> Estimated ready: Thu, Dec 10
        </motion.div>
      </motion.div>
    </motion.div>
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
            <motion.p className="hero-eyebrow" {...enter(0)}>
              <span aria-hidden="true" /> For alumni and graduating students
            </motion.p>
            <motion.h1 id="hero-title" {...enter(0.08)}>
              Your school records, <RotatingWord paused={paused} allowed={allowed} />
            </motion.h1>
            <motion.p className="hero-lead" {...enter(0.16)}>
              Verify your record once with the Registrar / Alumni Office. Then request your transcript or certificate and follow every step online, without lining up just to ask.
            </motion.p>
            <motion.div className="hero-ctas" {...enter(0.24)}>
              <button type="button" className="btn-primary btn-lg" onClick={() => navigate('register')}>
                Create account <ArrowRight aria-hidden="true" />
              </button>
              <button type="button" className="btn-ghost btn-lg" onClick={() => navigate('login')}>
                <LogIn aria-hidden="true" /> I already have one
              </button>
            </motion.div>
            <motion.ul className="hero-trust" {...enter(0.32)}>
              <li><ShieldCheck aria-hidden="true" /> Private by design</li>
              <li><BadgeCheck aria-hidden="true" /> Three ways to verify</li>
              <li><Clock aria-hidden="true" /> Track every request</li>
            </motion.ul>
          </div>
          <HeroVisual paused={paused} allowed={allowed} />
        </section>
      </main>

      <footer className="landing-footer">
        <p>No public alumni directory. Your record is visible only to you and authorized Staff.</p>
        <p><a href="/privacy">Privacy notice and terms of use</a></p>
      </footer>
    </div>
  );
}
