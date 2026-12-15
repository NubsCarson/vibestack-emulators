export const commandLine = () => ({ name: process.argv[2], port: process.env.PORT });
export const announce = (line: string) => { process.stdout.write(line); };
export const onShutdown = (stop: () => void) => {
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
};
