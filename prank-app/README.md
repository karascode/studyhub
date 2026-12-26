# Coo

A prank bot for WhatsApp. It runs a ridiculous pigeon subscription service, and you can take over the chat from your computer whenever you like. A built-in phone lets you try everything without a WhatsApp account.

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer. There is nothing to install.

```bash
npm start
```

Open <http://localhost:4310> and add a test chat. Chats and your script are saved in `data/coo.db`.

The full glass effect, where edges bend what's behind them, needs Chrome or Edge. Other browsers show frosted glass.

## What it does

- **Chats:** watch the bot, take over and type yourself, hand back, or reveal the prank.
- **Script:** change what the bot says, the replies people can pick, and where each one leads.
- **Phone:** see and text as your friend in a test chat.

Some behaviour is fixed on purpose. The bot only talks to people who message it first, the first message always explains STOP, STOP blocks both the bot and you, and every ending sends the reveal.

## Connect WhatsApp

This uses Meta's official WhatsApp Business Platform. It hasn't been tested against a live account yet.

1. Create an app at <https://developers.facebook.com> and add WhatsApp. Meta gives you a test number to start with. To use your own SIM later, register that number there.
2. Copy `.env.example` to `.env` and fill in the four WhatsApp values. Keep this file private.
3. Run `npm start`. The webhook listens on port 4311.
4. Point an HTTPS tunnel at port **4311**. Never expose 4310: the dashboard has no password.
5. In Meta's webhook settings, enter `https://your-tunnel-address/webhook` and your verify token, then subscribe to `messages`.
6. Have your friend message the number.

Good to know:

- WhatsApp only allows free-form replies for 24 hours after someone's last message.
- Your friend sees the number and the display name on the WhatsApp account. Meta and your carrier know whose it is.

## Test

```bash
npm test
```
