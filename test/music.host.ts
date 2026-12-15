export const playing = () => {
  const audio = document.querySelector("audio")
  const input = document.querySelector<HTMLInputElement>('[aria-label="Playback position"]')
  return audio && input && !audio.paused && audio.currentTime > 0 && input.valueAsNumber > 0
}
export const seeked = () => document.querySelector("audio")!.currentTime >= 3
export const buffered = () => (document.querySelector("audio")?.readyState ?? 0) >= 2
