// A covered or hidden window has its own timers slowed to once a second. A worker's are not.
self.onmessage = ({ data }: MessageEvent<number>) => {
  setInterval(() => self.postMessage(0), data);
};
