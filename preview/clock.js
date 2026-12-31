/* Time only passes in nextFrame, so that every frame of the video is drawn in full. */
(() => {
  let now = 0;
  let callbacks = [];
  let physics;
  performance.now = () => now;
  window.requestAnimationFrame = (callback) => callbacks.push(callback);

  const { instantiateStreaming } = WebAssembly;
  WebAssembly.instantiateStreaming = async (...args) => {
    const result = await instantiateStreaming.apply(WebAssembly, args);
    physics = result.instance.exports;
    return result;
  };

  window.nextFrame = (ms, action) => {
    if (action) physics.event(...action);
    now += ms;
    const due = callbacks;
    callbacks = [];
    for (const callback of due) callback(now);
    for (const transition of document.getAnimations()) advance(transition, ms);
  };

  function advance(transition, ms) {
    transition.pause();
    const time = (transition.currentTime ?? 0) + ms;
    if (time < transition.effect.getComputedTiming().endTime) transition.currentTime = time;
    else transition.finish();
  }
})();
