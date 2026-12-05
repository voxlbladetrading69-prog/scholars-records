import React, { useEffect, useState } from 'react';
import {
  CalendarX, ClipboardList, EyeOff, ListChecks, FileText, FileUp, GraduationCap, LogIn, MapPin, Plus, Scale, SearchX, ShieldCheck,
  Trash2, UserCheck, UserPlus,
} from 'lucide-react';
import { PhotoSlot } from '../components/PhotoSlot.jsx';
import { NewsCard, usePosts } from '../components/news.jsx';
import { api } from '../lib/api.js';
import { WEEKDAY_NAMES, closureDates, closureTimeText, formatClock, formatPeso } from '../lib/format.js';
import { officeNow, openStatus } from '../lib/office.js';

/* ---------- Office info (public, read-only endpoint) ---------- */

function useOfficeInfo() {
  const [info, setInfo] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api('/public/office-info').then((data) => { if (live) setInfo(data); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  return { info, failed };
}

/* ---------- Sections ---------- */

const CHANGES = [
  { before: 'Line up at the window just to ask if your transcript is ready.', now: 'Check its status on your phone.' },
  { before: 'Bring the same papers every time you request something.', now: 'Get verified once. Every request after that uses your approved record.' },
  { before: 'Travel to the office and find it closed.', now: 'Check office hours and closures here before you go.' },
];

function ChangesSection() {
  return (
    <section className="lp-section lp-changes" aria-labelledby="changes-title">
      <div className="lp-head">
        <h2 id="changes-title">What changes</h2>
      </div>
      <ul className="changes-list">
        {CHANGES.map((row) => (
          <li key={row.now}>
            <p className="changes-before"><span className="sr-only">Before: </span>{row.before}</p>
            <p className="changes-now"><span className="sr-only">Now: </span>{row.now}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STEPS = [
  { title: 'Create your account', text: 'Enter your name and email, then confirm your email with the code we send.' },
  { title: 'Complete your record and get verified', text: 'Fill in your record, then choose how to verify it: a supporting document, a registrar record match, or in person.' },
  { title: 'Request and track', text: 'Choose a document, follow its status, and pick it up at the office on your Pickup Date.' },
];

export const HAVE_READY = [
  'An email address you can open',
  'Your full name and date of birth',
  'Your student / alumni ID',
  'Your college / department and program',
  'Your graduation year, or expected year',
  'A supporting document, if you have one (school ID, alumni ID, diploma or similar). It’s optional.',
];

function HowSection() {
  return (
    <section id="how-it-works" className="lp-section lp-how" aria-labelledby="how-title">
      <div className="lp-head">
        <h2 id="how-title" tabIndex={-1}>How it works</h2>
        <p>Three steps. You do the first two once.</p>
      </div>
      <ol className="how-steps">
        {STEPS.map((step, i) => (
          <li key={step.title}>
            <span className="how-num" aria-hidden="true">{i + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </li>
        ))}
      </ol>
      <aside className="have-ready" aria-labelledby="ready-title">
        <h3 id="ready-title"><ListChecks aria-hidden="true" /> What to have ready</h3>
        <ul>
          {HAVE_READY.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </aside>
    </section>
  );
}

function feeText(info, failed, type) {
  if (type === 'other') return 'Set by the office after you submit';
  if (!info) return failed ? 'Shown after you log in' : 'Loading…';
  const fee = info.fees?.[type];
  return fee === null || fee === undefined ? 'Set by the office after you submit' : `${formatPeso(fee)} per copy`;
}

function processingText(info, failed, type) {
  if (type === 'other') return 'Depends on the document';
  if (!info) return failed ? 'Shown after you log in' : 'Loading…';
  return `About ${info.processingDays} office days`;
}

const SERVICES = [
  { type: 'transcript', icon: FileText, title: 'Transcript of Records', need: 'A verified record and the number of copies.' },
  { type: 'certificate_of_graduation', icon: GraduationCap, title: 'Certificate of Graduation', need: 'A verified record and the number of copies.' },
  { type: 'other', icon: Plus, title: 'Other documents', need: 'A verified record and a short description of the document you need.' },
];

function RequestsSection({ info, failed }) {
  return (
    <section id="requests" className="lp-section lp-requests" aria-labelledby="requests-title">
      <div className="lp-head">
        <h2 id="requests-title" tabIndex={-1}>What you can request</h2>
        <p>Once your record is verified, request any of these online from My requests, then pick it up at the office on your Pickup Date. Any fee is paid to the school directly, never on this site.</p>
      </div>
      <div className="services">
        {SERVICES.map(({ type, icon: Icon, title, need }) => (
          <article className="service" key={type}>
            <h3><span className="service-icon"><Icon aria-hidden="true" /></span>{title}</h3>
            <dl>
              <div><dt>What you need</dt><dd>{need}</dd></div>
              <div><dt>Processing time</dt><dd>{processingText(info, failed, type)}</dd></div>
              <div><dt>Fee</dt><dd>{feeText(info, failed, type)}</dd></div>
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

const PATHS = [
  { icon: FileUp, title: 'Supporting document', text: 'Upload a school ID, alumni ID, diploma, certificate or similar proof. Staff compare it with office records.' },
  { icon: ClipboardList, title: 'Registrar record match', text: 'No document? Enter your full details. Staff check every field against office records.' },
  { icon: UserCheck, title: 'In person', text: 'Visit the office with a valid ID. Staff confirm you against office records.' },
];

function VerifySection() {
  return (
    <section className="lp-section lp-verify" aria-labelledby="verify-title">
      <div className="lp-split">
        <div className="lp-head">
          <h2 id="verify-title">Three ways to get verified</h2>
          <p>You don’t need an ID document to use Scholars Records. Every path ends the same way: Staff approve your record, or tell you what to fix.</p>
        </div>
        <ul className="paths">
          {PATHS.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="path-icon"><Icon aria-hidden="true" /></span>
              <div><h3>{title}</h3><p>{text}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const PROMISES = [
  { icon: EyeOff, title: 'No public alumni directory', text: 'Your record is visible only to you and authorized Staff.' },
  { icon: SearchX, title: 'No searching for other people', text: 'Users can’t look each other up.' },
  { icon: ShieldCheck, title: 'Your documents stay private', text: 'Staff open them through short-lived links, every view is logged, and they’re deleted 90 days after the decision.' },
  { icon: Scale, title: 'Only what’s needed', text: 'We ask only for what verification needs, and never store full government ID numbers.' },
  { icon: Trash2, title: 'Deleting means erasing you', text: 'When your account is deleted, your personal data is erased. Only a record that something happened stays, with nothing that identifies you.' },
];

function PrivacySection() {
  return (
    <section className="lp-privacy" aria-labelledby="privacy-title">
      <div className="lp-privacy-inner">
        <div className="lp-head">
          <h2 id="privacy-title">Private by design</h2>
          <p>Built to follow the Data Privacy Act of 2012 (RA 10173).</p>
        </div>
        <ul className="promises">
          {PROMISES.map(({ icon: Icon, title, text }) => (
            <li key={title}><Icon aria-hidden="true" /><div><h3>{title}</h3><p>{text}</p></div></li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function HoursSection({ info, failed }) {
  const [, tick] = useState(0);
  // Re-check the open/closed line every minute.
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(t); }, []);
  const status = info ? openStatus(info) : null;
  const todayIndex = info ? officeNow(info.timeZone).weekday : -1;
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <section id="office-hours" className="lp-section lp-hours" aria-labelledby="hours-title">
      <div className="lp-split">
        <div>
          <div className="lp-head">
            <h2 id="hours-title" tabIndex={-1}>Office hours</h2>
            <p><MapPin aria-hidden="true" className="inline-icon" /> Registrar / Alumni Office. Pickups and in-person verification happen here.</p>
          </div>
          {failed && <p className="hours-status">Office hours couldn’t load. Try again later.</p>}
          {!info && !failed && <p className="hours-status">Loading office hours…</p>}
          {info && (
            <>
              <p className={`hours-status ${status.open ? 'is-open' : 'is-closed'}`}><span className="hours-dot" aria-hidden="true" />{status.text}</p>
              <table className="hours-table">
                <caption className="sr-only">Weekly office hours</caption>
                <tbody>
                  {order.map((day) => {
                    const sessions = info.officeHours.schedule[day];
                    return (
                      <tr key={day} className={day === todayIndex ? 'is-today' : undefined}>
                        <th scope="row">{WEEKDAY_NAMES[day]}{day === todayIndex && <span className="hours-today">Today</span>}</th>
                        <td>{sessions?.length ? sessions.map(([o, c], i) => <span className="hours-session" key={o}>{i > 0 && ', '}{formatClock(o)} to {formatClock(c)}</span>) : 'Closed'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
        <div className="hours-side">
          <PhotoSlot name="office" className="hours-photo" />
          <div className="closures">
            <h3><CalendarX aria-hidden="true" /> Upcoming closures</h3>
            {info && info.closures.length === 0 && <p>No closures are posted. The office keeps its regular hours.</p>}
            {info && info.closures.length > 0 && (
              <ul>
                {info.closures.map((c) => (
                  <li key={`${c.startDate}-${c.title}`}><strong>{c.title}</strong><span>{closureDates(c)}. {closureTimeText(c)}.</span></li>
                ))}
              </ul>
            )}
            {!info && <p>{failed ? 'Closures couldn’t load.' : 'Loading…'}</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

const FAQ = [
  { q: 'Can I claim my document the same day?', a: 'Usually not. When you request a document, you see an estimated ready date based on the office’s processing time and calendar. Staff set your Pickup Date when it’s ready, and you’ll see it on your request.' },
  { q: 'Why do I need to be verified first?', a: 'Your records are personal. Verification lets the office confirm you are the person the record belongs to before it releases any document.' },
  { q: 'I have no ID document. Can I still get verified?', a: 'Yes. Choose a registrar record match and enter your full details, or visit the office in person.' },
  { q: 'Why is there no alumni directory?', a: 'To protect your privacy. No one can browse or search for other users. Only you and authorized Staff can see your record.' },
  { q: 'How is my data protected?', a: 'Supporting documents are stored privately and opened only by authorized Staff through short-lived links. Every view is logged, and documents are deleted 90 days after the decision.' },
  { q: 'How do I delete my account?', a: 'Send a deletion request from your account page. When Staff approve it, your personal data is erased and can’t be recovered.' },
];

function FaqSection() {
  return (
    <section id="faq" className="lp-section lp-faq" aria-labelledby="faq-title">
      <div className="lp-split">
        <div className="lp-head">
          <h2 id="faq-title" tabIndex={-1}>Questions</h2>
          <p>Something else? Ask the Registrar / Alumni Office during office hours.</p>
        </div>
        <div className="faq-list">
          {FAQ.map(({ q, a }) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCta({ navigate }) {
  return (
    <section className="lp-final" aria-labelledby="final-title">
      <PhotoSlot name="graduation" className="final-photo" />
      <div className="final-panel">
        <h2 id="final-title">Get verified once. Request whenever you need to.</h2>
        <div className="hero-ctas">
          <button type="button" className="btn-primary btn-lg" onClick={() => navigate('register')}><UserPlus aria-hidden="true" /> Create account</button>
          <button type="button" className="btn-ghost btn-lg" onClick={() => navigate('login')}><LogIn aria-hidden="true" /> Log in</button>
        </div>
      </div>
    </section>
  );
}

/* ---------- Latest posts from the office (public ones only). Hidden when there are none. ---------- */

function NewsSection() {
  const { posts, timeZone, failed } = usePosts({ signedIn: false, limit: 3 });
  if (failed || !posts?.length) return null;
  return (
    <section className="lp-section lp-news" id="news" aria-labelledby="news-title">
      <div className="lp-head">
        <h2 id="news-title" tabIndex={-1}>Latest from the office</h2>
        <p>News, events and opportunities for alumni, and notices about the office.</p>
      </div>
      <div className="news-grid">{posts.map((post) => <NewsCard key={post.id} post={post} timeZone={timeZone} />)}</div>
      <a className="lp-news-more" href="#/news">See all news and events</a>
    </section>
  );
}

export function LandingSections({ navigate }) {
  const { info, failed } = useOfficeInfo();
  return (
    <>
      <ChangesSection />
      <HowSection />
      <RequestsSection info={info} failed={failed} />
      <VerifySection />
      <PrivacySection />
      <HoursSection info={info} failed={failed} />
      <NewsSection />
      <FaqSection />
      <FinalCta navigate={navigate} />
    </>
  );
}

// In-page links for the landing nav. They scroll with JavaScript because the app's router owns the URL hash.
export const SECTION_LINKS = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'requests', label: 'Requests' },
  { id: 'office-hours', label: 'Office hours' },
  { id: 'faq', label: 'Questions' },
];
