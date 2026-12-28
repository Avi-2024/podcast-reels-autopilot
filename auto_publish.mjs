import fs from 'node:fs';

const queuePath = new URL('./queue.json', import.meta.url);
const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
const item = queue.find((q) => q.status === 'pending');

if (!item) {
  console.log('No pending videos in queue.json. Exiting cleanly.');
  process.exit(0);
}

console.log(`Publishing queued item: ${item.id}`);

async function publishIG(publicVideoUrl, caption) {
  const { IG_USER_ID, IG_ACCESS_TOKEN, IG_API_HOST } = process.env;
  const igHost = (IG_API_HOST || 'graph.instagram.com').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const createRes = await fetch(`https://${igHost}/v21.0/${IG_USER_ID}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: 'REELS',
      video_url: publicVideoUrl,
      caption,
      share_to_feed: true,
      access_token: IG_ACCESS_TOKEN,
    }),
  });
  const container = await createRes.json();
  if (!createRes.ok || !container.id) throw new Error('IG container failed: ' + JSON.stringify(container));

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 6000));
    const stRes = await fetch(`https://${igHost}/v21.0/${container.id}?fields=status_code&access_token=${encodeURIComponent(IG_ACCESS_TOKEN)}`);
    const st = await stRes.json();
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR') throw new Error('IG processing error: ' + JSON.stringify(st));
  }

  const pubRes = await fetch(`https://${igHost}/v21.0/${IG_USER_ID}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: container.id, access_token: IG_ACCESS_TOKEN }),
  });
  const published = await pubRes.json();
  if (!pubRes.ok) throw new Error('IG publish failed: ' + JSON.stringify(published));
  console.log('[Instagram] Published Reel ID:', published.id);
  return published.id;
}

async function publishFB(publicVideoUrl, description) {
  const { FB_PAGE_ID, FB_PAGE_ACCESS_TOKEN } = process.env;
  const startRes = await fetch(`https://graph.facebook.com/v21.0/${FB_PAGE_ID}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_phase: 'start', access_token: FB_PAGE_ACCESS_TOKEN }),
  });
  const startData = await startRes.json();
  if (!startRes.ok || !startData.video_id || !startData.upload_url) {
    throw new Error('FB start failed: ' + JSON.stringify(startData));
  }
  const upRes = await fetch(startData.upload_url, {
    method: 'POST',
    headers: { Authorization: `OAuth ${FB_PAGE_ACCESS_TOKEN}`, file_url: publicVideoUrl },
  });
  const upData = await upRes.json();
  if (!upRes.ok || !upData.success) throw new Error('FB upload failed: ' + JSON.stringify(upData));

  const finRes = await fetch(`https://graph.facebook.com/v21.0/${FB_PAGE_ID}/video_reels`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      upload_phase: 'finish',
      video_id: startData.video_id,
      video_state: 'PUBLISHED',
      description,
      access_token: FB_PAGE_ACCESS_TOKEN,
    }),
  });
  const finData = await finRes.json();
  if (!finRes.ok || !finData.success) throw new Error('FB finish failed: ' + JSON.stringify(finData));
  console.log('[Facebook] Published Reel Video ID:', startData.video_id);
  return startData.video_id;
}

const igId = await publishIG(item.videoUrl, item.caption);
const fbId = await publishFB(item.videoUrl, item.caption);

item.status = 'published';
item.igId = igId;
item.fbId = fbId;
item.publishedAt = new Date().toISOString();
fs.writeFileSync(queuePath, JSON.stringify(queue, null, 2) + '\n', 'utf8');
console.log('Queue updated cleanly.');
