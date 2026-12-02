// Works the same on Windows, macOS and Linux: sets demo mode, builds, then starts the server.
process.env.DEMO_MODE = '1';
await import('./build');
await import('../server/main');
export {};
