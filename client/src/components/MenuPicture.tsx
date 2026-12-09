import React, { useEffect, useState } from 'react';
import { formatDateIN } from '../lib/api';

type Menu = { menu_date?: unknown; meal_slot?: unknown; items_json?: unknown };
async function drawMenu(menu: Menu, business: string) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Menu image preview is unavailable.');
  const logo = new Image();
  logo.src = '/icons/icon-192.svg';
  await logo.decode();
  const lines: string[] = [];
  const items = JSON.parse(String(menu.items_json)) as Array<{name:string}>;
  ctx.font = '32px sans-serif';
  for (const item of items) {
    let line = '• ';
    for (const char of item.name) {
      if (ctx.measureText(line + char).width > 620) { lines.push(line); line = '  '; }
      line += char;
    }
    lines.push(line);
  }
  canvas.width = 720;
  canvas.height = 252 + lines.length * 50;
  ctx.fillStyle = '#fff7e8'; ctx.fillRect(0,0,720,canvas.height);
  ctx.fillStyle = '#114d47'; ctx.fillRect(0,0,720,150);
  ctx.drawImage(logo,36,22,48,48);
  ctx.font = 'bold 26px sans-serif'; ctx.fillStyle = '#ffffff'; ctx.fillText('MessBridge',100,57);
  ctx.font = 'bold 37px Georgia'; ctx.fillText(business,36,119,646);
  ctx.fillStyle = '#114d47'; ctx.font = 'bold 25px sans-serif';
  ctx.fillText(String(menu.meal_slot).toUpperCase() + '   ·   ' + formatDateIN(String(menu.menu_date)),36,204);
  ctx.font = '32px sans-serif'; ctx.fillStyle = '#302e28';
  lines.forEach((line,i)=>ctx.fillText(line,40,260+i*50));
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(new Error('Could not create menu image.')), 'image/png'));
}

export function MenuPicture({menu,business}:{menu:Menu;business:string}) {
  const [url,setUrl] = useState(''), [error,setError] = useState('');
  useEffect(()=>{
    let active=true, objectUrl='';
    setUrl(''); setError('');
    drawMenu(menu,business).then(blob=>{
      if(active){ objectUrl=URL.createObjectURL(blob); setUrl(objectUrl); }
    }).catch(err=>{if(active)setError(err.message);});
    return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[menu,business]);
  return <div className="mt-3">{url && <>
    <img src={url} alt={'Menu for ' + menu.menu_date + ' at ' + business} className="w-72 max-w-full rounded-lg" />
    <a href={url} download={'MessBridge-'+menu.menu_date+'-'+menu.meal_slot+'.png'} className="inline-block py-2 font-semibold text-teal-800">Download menu image</a>
  </>}{error && <span role="alert">{error}</span>}</div>;
}
