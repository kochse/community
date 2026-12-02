// Prints a new VAPID key pair for web push: `node apps/api/scripts/vapid-keys.ts`
import { generateVapidKeys } from "../src/webpush.ts";

const keys = await generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log(`VAPID_SUBJECT=mailto:you@example.com`);
