import { startApolloEmulator } from "./api/apollo-emulator.ts";
import { startBoardsEmulator } from "./api/boards-emulator.ts";
import { startCommunityEmulator } from "./api/community-emulator.ts";
import { demoSender, startMailEmulator } from "./api/mail-emulator.ts";
import { startPageReelsEmulator } from "./api/page-reels-emulator.ts";
import { startPinsEmulator } from "./api/pins-emulator.ts";
import { startProfessionalEmulator } from "./api/professional-emulator.ts";
import { startSocialEmulator } from "./api/social-emulator.ts";
import { startThreadsEmulator } from "./api/threads-emulator.ts";
import { startBrowserEmulator } from "./web/browser-emulator.ts";

const services = {
  apollo: startApolloEmulator,
  boards: startBoardsEmulator,
  community: startCommunityEmulator,
  mail: (port: number) => startMailEmulator(demoSender, port),
  marketing: async (port: number) => {
    const browser = await startBrowserEmulator(port);
    return { origin: browser.origin, close: () => browser.stop() };
  },
  "page-reels": startPageReelsEmulator,
  pinterest: startPinsEmulator,
  professional: startProfessionalEmulator,
  social: startSocialEmulator,
  threads: startThreadsEmulator,
};

export const gtmServiceNames = Object.freeze(Object.keys(services));

export async function startGtmService(name: string, port = 0) {
  if (!Object.hasOwn(services, name)) throw new Error("Choose a GTM service from " + gtmServiceNames.join(", "));
  if (!Number.isSafeInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) {
    throw new Error("Expected 0 or a local port between 1024 and 65535");
  }
  const server = await services[name as keyof typeof services](port);
  const url = URL.parse(server.origin);
  if (!url || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.origin !== server.origin ||
    Number(url.port) < 1024 || (port && Number(url.port) !== port)) {
    await server.close();
    throw new Error("GTM service bound to an unexpected address");
  }
  return server;
}

if (import.meta.main) {
  const service = await startGtmService(process.argv[2], Number(process.env.PORT ?? 0));
  process.stdout.write(process.argv[2] + " · " + service.origin + "\n");
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { void service.close(); });
}
