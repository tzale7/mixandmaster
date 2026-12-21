import { analyze, decodePCM } from './engine.js';
const run = song => postMessage({ result: analyze(song, (p, step) => postMessage({ p, step })) });
onmessage = ({ data }) => {
  try {
    if (data.buf) { // WAV and AIFF: read the raw samples here. Anything else goes back to the browser's own decoder.
      const song = decodePCM(data.buf);
      if (!song) return postMessage({ needDecode: data.buf }, [data.buf]);
      if (song.ch[0].length / song.sr > data.max) return postMessage({ error: 'long' });
      run(song);
    } else run(data.song);
  } catch (e) { postMessage({ error: String(e && e.message || e) }); }
};
