import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, BadgeCheck, CalendarCheck, Check, Clock, FileText, LogIn, ShieldCheck } from 'lucide-react';
import { LedgerBackground } from '../components/LedgerBackground.jsx';
import { PhotoSlot } from '../components/PhotoSlot.jsx';
import '../landing.css';

const ROTATING_WORDS = ['verified.', 'requested.', 'tracked.', 'ready for pickup.'];
// Fictional sample request for the hero card. Never real data.
const SAMPLE_STEPS = ['Submitted', 'Processing', 'Ready for pickup', 'Picked up'];

const ease = [0.22, 1, 0.36, 1];
const rise = (delay = 0) => ({
  initial: { opacity: 0, y: 18 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.7, ease, delay },
});

function useCycle(length, ms, enabled = true) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setInterval(() => setIndex((i) => (i + 1) % length), ms);
    return () => clearInterval(timer);
  }, [length, ms, enabled]);
  return index;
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
      <nav className="landing-nav-actions" aria-label="Account">
        <button type="button" className="btn-ghost" onClick={() => navigate('login')}>
          <LogIn aria-hidden="true" /> Log in
        </button>
        <button type="button" className="btn-primary" onClick={() => navigate('register')}>
          Create account <ArrowRight aria-hidden="true" />
        </button>
      </nav>
    </header>
  );
}

function RotatingWord() {
  const reduce = useReducedMotion();
  const index = useCycle(ROTATING_WORDS.length, 2600, !reduce);
  return (
    <span className="rotating-word">
      {/* Screen readers get one stable sentence instead of a changing word. */}
      <span className="sr-only">verified, requested and tracked online.</span>
      <AnimatePresence mode="wait" initial={false}>
        <motion.em
          key={ROTATING_WORDS[index]}
          aria-hidden="true"
          initial={{ opacity: 0, y: '0.45em', filter: 'blur(6px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: '-0.45em', filter: 'blur(6px)' }}
          transition={{ duration: 0.45, ease }}
        >
          {ROTATING_WORDS[index]}
        </motion.em>
      </AnimatePresence>
    </span>
  );
}

function SampleTrackerCard() {
  const reduce = useReducedMotion();
  const step = useCycle(SAMPLE_STEPS.length, 2200, !reduce);
  const current = reduce ? 1 : step;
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
      <div className="tracker-bar"><motion.span animate={{ width: `${((current + 1) / SAMPLE_STEPS.length) * 100}%` }} transition={{ duration: 0.6, ease }} /></div>
    </div>
  );
}

function HeroVisual() {
  const reduce = useReducedMotion();
  const bob = (amount, duration, delay = 0) => (reduce ? {} : {
    animate: { y: [0, -amount, 0] },
    transition: { duration, repeat: Infinity, ease: 'easeInOut', delay },
  });
  return (
    <motion.div className="hero-visual" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.9, ease, delay: 0.15 }}>
      <PhotoSlot name="hero" className="hero-photo" />
      <motion.div className="hero-float hero-float-tracker" {...rise(0.55)}>
        <motion.div {...bob(8, 6)}><SampleTrackerCard /></motion.div>
      </motion.div>
      <motion.div className="hero-float hero-float-verified" {...rise(0.75)}>
        <motion.div className="float-card verified-card" {...bob(6, 5, 0.8)}>
          <span className="verified-seal"><BadgeCheck aria-hidden="true" /></span>
          <div><strong>Record verified</strong><span>Features unlocked</span></div>
        </motion.div>
      </motion.div>
      <motion.div className="hero-float hero-float-date" {...rise(0.95)}>
        <motion.div className="float-chip" {...bob(5, 4.5, 1.6)}>
          <CalendarCheck aria-hidden="true" /> Estimated ready: Thu, Dec 10
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

export function Landing({ navigate }) {
  return (
    <div className="landing-page">
      <LedgerBackground />
      <a className="skip-link" href="#main">Skip to content</a>
      <LandingNav navigate={navigate} />

      <main id="main">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <motion.p className="hero-eyebrow" {...rise(0)}>
              <span aria-hidden="true" /> For alumni and graduating students
            </motion.p>
            <motion.h1 id="hero-title" {...rise(0.08)}>
              Your school records, <RotatingWord />
            </motion.h1>
            <motion.p className="hero-lead" {...rise(0.16)}>
              Verify your record once with the Registrar / Alumni Office. Then request your transcript or certificate and follow every step online, without lining up just to ask.
            </motion.p>
            <motion.div className="hero-ctas" {...rise(0.24)}>
              <button type="button" className="btn-primary btn-lg" onClick={() => navigate('register')}>
                Create your account <ArrowRight aria-hidden="true" />
              </button>
              <button type="button" className="btn-ghost btn-lg" onClick={() => navigate('login')}>
                <LogIn aria-hidden="true" /> I already have one
              </button>
            </motion.div>
            <motion.ul className="hero-trust" {...rise(0.32)}>
              <li><ShieldCheck aria-hidden="true" /> Private by design</li>
              <li><BadgeCheck aria-hidden="true" /> Three ways to verify</li>
              <li><Clock aria-hidden="true" /> Track every request</li>
            </motion.ul>
          </div>
          <HeroVisual />
        </section>
      </main>

      <footer className="landing-footer">
        <p>No public alumni directory. Your record is visible only to you and authorized Staff.</p>
        <p><a href="/privacy">Privacy notice and terms of use</a></p>
      </footer>
    </div>
  );
}
