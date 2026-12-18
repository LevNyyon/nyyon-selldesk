// The gateway pool. One gateway per outside service; a gateway never reasons and never calls another gateway.
// Add a service: write src/gateways/<slug>.js from the nyyon-lite template and list it here.
import desk from './desk.js';
import files from './files.js';
import mailer from './mailer.js';
import llm from './llm.js';

export const GATEWAYS = { desk, files, mailer, llm };
