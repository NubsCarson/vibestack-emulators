export const env = (name: string) => process.env[name]
export const print = (text: string) => { process.stdout.write(text) }
export const onSignal = (signal: string, stop: () => void) => { process.once(signal, stop) }
