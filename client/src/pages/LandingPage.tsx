import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronRight, CirclePause, CirclePlay, ClipboardList, CreditCard, LayoutGrid, MapPin, Package, Receipt, Salad, ShoppingBag, Store, Users, UtensilsCrossed, Wallet } from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { FoodParticles, magnetic, pointerDepth, resetDepth } from '../components/FoodMotion';
import { SoftwarePricing, useOwnerDestination } from '../components/SoftwarePricing';

const reasons = [
  { title: 'Discover nearby messes', text: 'Find local messes, hostel kitchens and tiffin services around Nagpur.', icon: MapPin, dish: 'coriander' },
  { title: 'Compare flexible meal plans', text: 'Check what’s included, see real prices and find a plan for your routine.', icon: ClipboardList, dish: 'rice' },
  { title: 'Book meals directly', text: 'Send a booking request and follow its status in your customer portal.', icon: CalendarDays, dish: 'dal' },
  { title: 'Run a smarter mess', text: 'Manage customers, attendance, payments and daily menus from one workspace.', icon: Store, dish: 'sabzi' },
];

const foods = [
  { dish: 'chapati', title: 'Customer management', x: 27, y: 66 },
  { dish: 'rice', title: 'Fee management', x: 55, y: 69 },
  { dish: 'dal', title: 'Attendance tracking', x: 76, y: 47 },
  { dish: 'sabzi', title: 'Daily menus', x: 65, y: 24 },
  { dish: 'salad', title: 'Expense management', x: 40, y: 23 },
  { dish: 'pickle', title: 'Marketplace', x: 22, y: 39 },
  { dish: 'sweet', title: 'Business growth', x: 76, y: 69 },
];

const foodBenefits = [
  'Keep customer records, meal plans and joining dates together.',
  'Track dues, record collections and issue payment receipts.',
  'See attendance by meal and review corrections in the owner portal.',
  'Publish daily dishes so customers can check what’s being served.',
  'Record purchases and track operating expenses alongside income.',
  'Reach local customers through your approved Discover listing.',
  'Review financial reports and marketplace enquiries as your business grows.',
];

const workflow = {
  customers: [
    [MapPin, 'Find a mess', 'Look for meals near your campus, hostel or home.'],
    [ClipboardList, 'Compare plans', 'Review menus, meal timings and subscription prices.'],
    [CalendarDays, 'Book your plan', 'Send a request and track the owner’s response.'],
    [UtensilsCrossed, 'Enjoy daily meals', 'Check your joining date, menus and receipts in your portal.'],
  ],
  owners: [
    [Store, 'Register your mess', 'Set up your business address and first listing.'],
    [Check, 'Submit for approval', 'Send your listing to the MessBridge team for review.'],
    [ShoppingBag, 'Appear on Discover', 'Your complete listing goes live when approved.'],
    [LayoutGrid, 'Manage your business', 'Handle bookings, customers and daily operations in one place.'],
  ],
} as const;

const workspace = [
  [Users, 'Customers'], [CreditCard, 'Fee collection'], [CalendarDays, 'Attendance'], [UtensilsCrossed, 'Daily menus'],
  [Wallet, 'Expenses'], [Package, 'Inventory'], [Receipt, 'Financial reports'], [Store, 'Marketplace enquiries'],
] as const;

export function LandingPage() {
  const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [audience, setAudience] = useState<'customers' | 'owners'>('customers');
  const [selectedFood, setSelectedFood] = useState(0);
  const [selectedWorkspace, setSelectedWorkspace] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const ownerDestination = useOwnerDestination();

  useEffect(() => {
    const scope = root.current;
    if (!scope) return;
    if (paused) document.documentElement.dataset.motionPaused = 'true';
    const hero = scope.querySelector('.food-hero');
    const observer = new IntersectionObserver(([entry]) => {
      hero?.classList.toggle('hero-in-view', entry.isIntersecting);
    });
    if (hero) observer.observe(hero);
    let dispose: (() => void) | undefined;
    let cancelled = false;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => { if (reduce.matches) setPaused(true); };
    reduce.addEventListener('change', update);
    if (!paused && !reduce.matches) {
      void Promise.all([import('gsap'), import('gsap/ScrollTrigger')]).then(([{ gsap }, { ScrollTrigger }]) => {
        if (cancelled) return;
        gsap.registerPlugin(ScrollTrigger);
        const context = gsap.context(() => {
          const stack = gsap.utils.toArray<HTMLElement>('.tiffin-tier');
          gsap.timeline({ scrollTrigger: { trigger: '.tiffin-story', start: 'top 81%', end: 'bottom 26%', scrub: .55 } })
            .to('.tiffin-lid', { yPercent: -210, xPercent: -15, rotateZ: -13, rotateX: 15, duration: .2, ease: 'power2.inOut' }, 0)
            .to(stack, {
              xPercent: (i) => [-24, 23, -21, 17][i],
              yPercent: (i) => [-130, -53, 35, 110][i],
              rotateZ: (i) => [-10, 7, -8, 10][i],
              rotateX: -13, stagger: .035, duration: .38, ease: 'power2.inOut',
            }, .07)
            .to('.tier-food', { opacity: 1, y: -10, stagger: .05, duration: .17 }, .2)
            .to({}, { duration: .16 })
            .to('.tier-food', { opacity: 0, y: 0, duration: .12 }, .74)
            .to(stack, { xPercent: 0, yPercent: 0, rotateZ: 0, rotateX: 0, duration: .25, ease: 'power2.inOut' }, .75)
            .to('.tiffin-lid', { yPercent: 0, xPercent: 0, rotateZ: 0, rotateX: 0, duration: .18 }, .88);

          gsap.fromTo('.plate-dish', { x: (index) => index % 2 ? 85 : -85, y: (index) => index % 2 ? 48 : -48, scale: .38, rotate: (index) => index % 2 ? 28 : -28, opacity: 0 },
            { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1, stagger: .095, ease: 'back.out(1.25)',
              scrollTrigger: { trigger: '.thali-story', start: 'top 84%', end: 'center 44%', scrub: .55 } });

          gsap.to('.hero-art img', { yPercent: 8, scale: 1.08, ease: 'none',
            scrollTrigger: { trigger: '.food-hero', start: 'top top', end: 'bottom top', scrub: true } });
          gsap.to('.food-progress', { scaleX: 1, ease: 'none',
            scrollTrigger: { trigger: scope, start: 'top top', end: 'bottom bottom', scrub: true } });
          gsap.utils.toArray<HTMLElement>('[data-rise]').forEach((element) => {
            gsap.from(element, { y: 18, duration: .55, ease: 'power2.out',
              scrollTrigger: { trigger: element, start: 'top 93%', once: true } });
          });
        }, scope);
        dispose = () => context.revert();
      }).catch(() => {});
    }
    return () => {
      cancelled = true;
      dispose?.();
      observer.disconnect();
      reduce.removeEventListener('change', update);
      delete document.documentElement.dataset.motionPaused;
    };
  }, [paused]);

  return <PublicLayout>
    <div className="food-landing" ref={root}>
      <div className="food-progress" aria-hidden="true" />
      <section className="food-hero" onPointerMove={pointerDepth} onPointerLeave={resetDepth}>
        <div className="hero-art">
          <picture><source media="(max-width: 620px)" srcSet="/food/tiffin-hero-small.webp" />
            <img src="/food/tiffin-hero.webp" width="1440" height="960" fetchPriority="high" alt="Stainless steel Indian tiffin with rice, dal, chapati and coriander" /></picture>
        </div>
        <div className="hero-steam" aria-hidden="true"><i /><i /><i /></div>
        <div className="hero-overlay" aria-hidden="true" />
        <FoodParticles paused={paused} />
        <div className="food-shell hero-content">
          <p className="food-kicker hero-kicker"><MapPin size={14} /> MADE FOR NAGPUR</p>
          <h1>Good food.<br /><em>Better management.</em></h1>
          <p className="hero-description">Discover your perfect mess. Manage your food business effortlessly.</p>
          <div className="hero-actions">
            <Link className="food-button food-button--cream" to="/discover" {...magnetic}>Discover Messes <ArrowUpRight size={19} /></Link>
            <Link className="food-button food-button--outline" to={ownerDestination} {...magnetic}>List Your Mess <ArrowRight size={17} /></Link>
          </div>
        </div>
        <a href="#how-it-works" className="hero-scroll"><ArrowDown size={15} /> How it works</a>
        <button type="button" className="hero-pause" aria-pressed={paused} onClick={() => setPaused((value) => !value)}>
          {paused ? <CirclePlay size={17} /> : <CirclePause size={17} />}{paused ? 'Play motion' : 'Pause motion'}
        </button>
      </section>

      <div className="food-service-strip" aria-label="Marketplace categories">
        <div className="food-shell"><span><UtensilsCrossed /> Local messes</span><span><ShoppingBag /> Tiffin services</span><span><Users /> Hostel & PG dining</span><span><Store /> Canteens</span></div>
      </div>

      <section id="how-it-works" className="food-shell food-section tiffin-story">
        <div className="food-section-heading" data-rise><p className="food-kicker">How it works</p>
          <h2>More inside every tiffin.</h2><p>From finding your next meal to running a busy kitchen, it’s all here.</p></div>
        <div className="food-story-grid">
          <div className="tiffin-stage" aria-hidden="true">
            <div className="tiffin-shadow" />
            <div className="tiffin-object">
              <div className="tiffin-lid"><i /></div>
              {reasons.map(({ dish }, index) => <div key={dish} className="tiffin-tier" style={{ '--tier': index } as CSSProperties}>
                <span className="tiffin-rim" /><span className={`tier-food dish-${dish}`} /><span className="tiffin-clasp" />
              </div>)}
            </div>
          </div>
          <div className="tiffin-features">
            {reasons.map(({ title, text, icon: Icon }) => <article className="story-feature" key={title} data-rise><span><Icon size={22} /></span>
              <div><h3>{title}</h3><p>{text}</p></div></article>)}
          </div>
        </div>
      </section>

      <section className="thali-story">
        <div className="food-shell food-section food-story-grid">
          <div className="thali-copy" data-rise><p className="food-kicker">For mess owners</p><h2>A full plate.<br />One workspace.</h2>
            <p>Pick a dish to see how MessBridge helps manage a different part of your day.</p>
            <div className="thali-benefits" aria-label="Mess management features">
              {foods.map(({ title, dish }, index) => <button key={dish} aria-pressed={selectedFood === index} type="button"
                onClick={() => setSelectedFood(index)}><span className={`dish-swatch dish-${dish}`} />{title}</button>)}
            </div>
            <p className="thali-benefit-detail" aria-live="polite">{foodBenefits[selectedFood]}</p>
          </div>
          <div className="thali-stage" aria-hidden="true"><div className="steel-plate">
            {foods.map(({ dish, x, y }, index) => <div className="plate-position" key={dish} style={{ left: `${x}%`, top: `${y}%` }}>
              <div className={`plate-dish dish-${dish}${selectedFood === index ? ' dish-selected' : ''}`} />
            </div>)}
          </div></div>
        </div>
      </section>

      <section className="food-shell food-section">
        <div className="food-section-heading pricing-heading" data-rise><div><p className="food-kicker">Getting started</p><h2>From kitchen to table.</h2></div>
          <div className="food-segment" aria-label="Choose a workflow">
            <button type="button" aria-pressed={audience === 'customers'} onClick={() => setAudience('customers')}>For customers</button>
            <button type="button" aria-pressed={audience === 'owners'} onClick={() => setAudience('owners')}>For owners</button>
          </div>
        </div>
        <div className="food-steps" key={audience}>
          <svg aria-hidden="true" viewBox="0 0 800 100" preserveAspectRatio="none"><path d="M0 56 C125 100 150 5 270 44 S430 100 530 55 S690 8 800 48" /></svg>
          {workflow[audience].map(([Icon, title, description]) => <article key={title}><span><Icon size={25} /></span>
            <h3>{title}</h3><p>{description}</p></article>)}
        </div>
      </section>

      <section className="food-showcase">
        <div className="food-shell food-section food-story-grid">
          <div className="food-section-heading" data-rise><p className="food-kicker">Owner software</p>
            <h2>Built for<br />busy kitchens.</h2><p>See how day-to-day operations fit together in the owner workspace.</p>
            <Link className="food-button food-button--cream" to={ownerDestination} {...magnetic}>Get Started <ArrowUpRight size={17} /></Link>
          </div>
          <div className="workspace-preview" data-rise>
            <div className="workspace-label"><Store size={17} /> Owner workspace <small>Illustrative preview</small></div>
            <div className="workspace-tabs" aria-label="Explore owner tools">
              {workspace.map(([Icon, label], index) => <button key={label} type="button" aria-pressed={index === selectedWorkspace} onClick={() => setSelectedWorkspace(index)}>
                <Icon size={17} />{label}</button>)}
            </div>
            <div className="workspace-panel" key={selectedWorkspace}>
              <strong>{workspace[selectedWorkspace][1]}</strong>
              <div className="workspace-chart" aria-hidden="true">{[28, 45, 36, 64, 58, 79, 69, 96].map((n, i) => <i key={i} style={{ '--bar': `${n}%`, '--bar-order': i } as CSSProperties} />)}</div>
            </div>
          </div>
        </div>
      </section>
      <SoftwarePricing />
      <section className="food-shell food-section food-final">
        <div><h2>Find a meal worth coming back for.</h2><Link className="food-button food-button--dark" to="/discover" {...magnetic}>Explore Discover <ChevronRight size={18} /></Link></div>
        <img src="/food/thali.webp" srcSet="/food/thali-small.webp 520w, /food/thali.webp 900w" sizes="(max-width: 540px) 100vw, 50vw" width="900" height="600" loading="lazy" alt="Indian thali with chapati, rice, dal, sabzi, salad, pickle and a sweet" />
      </section>
    </div>
  </PublicLayout>;
}
