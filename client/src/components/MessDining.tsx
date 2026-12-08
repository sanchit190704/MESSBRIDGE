import React, { useState } from 'react';
import { Coffee, Moon, Salad, Sun } from 'lucide-react';
import { formatDateIN } from '../lib/api';

export function MessGallery({ name, photos }: { name: string; photos: string[] }) {
  const [selected, setSelected] = useState(0);
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const available = photos.filter((src) => !failed.has(src));
  const index = Math.min(selected, available.length - 1);
  const source = available[index];
  return <section aria-label="Mess photography">
    <div className="food-gallery">
      <img key={source || 'illustration'} src={source || '/food/thali.webp'} alt={source ? `${name}, photo ${index + 1}` : 'Illustrative Indian thali'}
        width="900" height="375" decoding="async"
        onError={source ? () => setFailed((current) => new Set(current).add(source)) : undefined} />
      {!source && <span className="absolute bottom-2 left-2 rounded bg-stone-900/90 px-2 py-1 text-xs text-white">Illustrative photo</span>}
    </div>
    {available.length > 1 && <div className="food-gallery-controls" aria-label="Choose a listing photo">
      {available.map((photo, position) => <button key={photo} type="button" aria-label={`Photo ${position + 1}`} aria-pressed={position === index}
        onClick={() => setSelected(position)}>{position + 1}</button>)}
    </div>}
  </section>;
}

const mealSlots = [['breakfast', 'Breakfast', Coffee], ['lunch', 'Lunch', Sun], ['snacks', 'Snacks', Salad], ['dinner', 'Dinner', Moon]] as const;
type MealSlot = typeof mealSlots[number][0];

function shiftDate(date: string, days: number) {
  const instant = new Date(`${date}T00:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function weekOf(date: string) {
  const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();
  return shiftDate(date, -((dayOfWeek + 6) % 7));
}

function MenuPhoto({ source }: { source: string }) {
  const [failed, setFailed] = useState(false);
  const photo = failed ? '' : source;
  return <div>
    <img src={photo || '/food/thali-small.webp'} alt={photo ? 'Photo of this published menu' : ''} loading="lazy" width="520" height="347"
      onError={photo ? () => setFailed(true) : undefined} />
    {!photo && <small className="text-stone-600">Illustrative photo</small>}
  </div>;
}

export function PublicMenuBoard({ menus }: { menus: Array<Record<string, unknown>> }) {
  const dates = [...new Set(menus.map((menu) => String(menu.menu_date)))].sort();
  const [current, setCurrent] = useState(dates[0] || '');
  const [slot, setSlot] = useState<MealSlot>((menus[0]?.meal_slot as MealSlot) || 'lunch');
  const selectedDate = current || dates[0];
  const entries = menus.filter((menu) => String(menu.menu_date) === selectedDate && menu.meal_slot === slot);
  const weeks = [...new Set(dates.map(weekOf))];
  const start = selectedDate ? weekOf(selectedDate) : '';
  const currentWeek = weeks.indexOf(start);
  const week = start ? Array.from({ length: 7 }, (_, day) => shiftDate(start, day)) : [];
  const selectWeek = (index: number) => setCurrent(dates.find((date) => weekOf(date) === weeks[index]) || weeks[index]);
  return <section id="menu" className="food-menu-board">
    <h2 className="text-xl font-bold">Daily menu</h2>
    {dates.length === 0 ? <p className="mt-2 text-sm text-stone-600">No upcoming public menus published yet.</p> : <>
      <div className="food-menu-select" aria-label="Choose a meal date">
        {currentWeek > 0 && <button type="button" aria-label="Earlier menu dates" onClick={() => selectWeek(currentWeek - 1)}>‹</button>}
        {week.map((date) => <button key={date} type="button" aria-pressed={date === selectedDate} aria-label={`Menu for ${formatDateIN(date)}`}
          onClick={() => {
            setCurrent(date);
            const firstMeal = menus.find((menu) => String(menu.menu_date) === date && menu.meal_slot === slot)
              || menus.find((menu) => String(menu.menu_date) === date);
            if (firstMeal) setSlot(firstMeal.meal_slot as MealSlot);
          }}>{formatDateIN(date).slice(0, 5)}</button>)}
        {weeks.length > currentWeek + 1 && <button type="button" aria-label="Later menu dates" onClick={() => selectWeek(currentWeek + 1)}>›</button>}
      </div>
      <div className="food-menu-select" aria-label="Choose a meal">
        {mealSlots.map(([key, label, Icon]) => <button type="button" key={key} aria-pressed={slot === key} onClick={() => setSlot(key)}><Icon size={16} /> {label}</button>)}
      </div>
      {entries.length === 0 ? <p className="text-sm text-stone-600">No {slot} menu published for {formatDateIN(selectedDate)}.</p> :
        <div className="space-y-3" key={`${selectedDate}-${slot}`}>
          {entries.map((entry) => <article key={String(entry.id)} className="food-menu-inner rounded-xl bg-orange-50/60 p-3">
            <MenuPhoto source={String(entry.photo_url || '')} />
            <div><h3 className="font-semibold capitalize">{slot} · {formatDateIN(selectedDate)}</h3>
              {(entry.items as Array<{ name: string; description?: string; dietary?: string }>).map((item, index) =>
                <details key={`${item.name}-${index}`} className="mt-2 rounded-lg border border-orange-200 bg-white p-2 text-sm">
                  <summary className="cursor-pointer font-semibold">{item.name}
                    {item.dietary && <span className="ml-2 rounded-md bg-green-50 px-1.5 py-0.5 text-xs font-normal text-green-900">{item.dietary.replaceAll('_', ' ')}</span>}
                  </summary>
                  <p className="mt-1 text-stone-600">{item.description || 'No additional description provided.'}</p>
                </details>)}
            </div>
          </article>)}
        </div>}
    </>}
  </section>;
}
