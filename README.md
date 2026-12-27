# Family Hub

A private family organiser that runs on your own Docker machine. It has a shared calendar, meals and recipes, a shopping list, birthdays, bin collections and insurance renewals. It works in any browser, and as an app on your phones.

It's made for the UK: UK time, Tesco searches and British dates.

## What you need

- A machine that's always on, with Docker and Docker Compose.
- An iCloud account, if you want the shared calendar. Everything else works without it.
- Optional: a Paprika Cloud Sync account for recipes, and Home Assistant for bin collections.

## Install

1. On your Docker machine, run:

   ```
   git clone https://github.com/gbredneck/family-hub.git
   cd family-hub
   sudo sh install.sh
   ```

   If it says `git` isn't found, install it first: `sudo apt install git` on Ubuntu, Debian or Raspberry Pi OS.

2. Open `http://YOUR-MACHINE:8192`, using your Docker machine's name or IP address.
3. Create your accounts **straight away**. Until you do, anyone on your network who opens the page could set it up instead.

If port 8192 is already in use, change `PORT` in the `.env` file and run `sudo sh install.sh` again.

## Connect your things

These are all in **Settings**, the sliders icon at the top right.

**Family calendar (iCloud)**

1. Go to https://account.apple.com, then **Sign-In and Security**, and create an **app-specific password**. Your normal Apple password won't work.
2. In the Hub, enter your Apple Account email and that password.
3. Choose the calendar that new events go in. A shared iCloud calendar is best, so everyone's iPhone shows the same thing. Tick only the calendars you're happy for everyone in the Hub to see.

**Bank holidays**

Under **Other calendars**, add this link. It covers England and Wales. For Scotland or Northern Ireland, get the link from https://www.gov.uk/bank-holidays.

```
https://www.gov.uk/bank-holidays/england-and-wales.ics
```

**Paprika**

Use your Paprika Cloud Sync email and password. The first copy can take a while if you have a lot of recipes. Nothing in Paprika is ever changed. Paprika doesn't officially support this, so it could stop working one day.

If recipes or photos are missing, export them from Paprika in **Paprika Recipe Format**, copy the file into the `data` folder, and run:

```
sudo docker exec family-hub python import_paprika.py
```

Delete the export from `data` afterwards.

**Bin collections**

This needs Home Assistant, with your council's collections already in it as a calendar. The Waste Collection Schedule integration does this for many councils.

1. In Home Assistant, create a separate user that isn't an administrator, and sign in as that user.
2. In that user's profile, under **Security**, create a **long-lived access token**.
3. In the Hub, enter your Home Assistant address, the calendar's name (such as `calendar.my_council`) and the token.

**More people**

Add them under **Name and people**. Everyone can see and change everything.

## Put it on your phones

On an iPhone, open the Hub in Safari, tap **Share**, then **Add to Home Screen**.

The shopping list can also work away from home, but only if you open the Hub at an **https** address. If you already use a reverse proxy such as Nginx Proxy Manager, point it at port 8192. If not, Tailscale is an easy way to get a private https address that also works when you're out.

**Don't open port 8192 on your router.** The Hub is meant for your home network or a VPN.

## Update

In the `family-hub` folder, fetch the new version and run the installer again. Your data and `.env` are kept.

```
git pull
sudo sh install.sh
```

## Back up

Everything is in the `data` folder. To copy it safely:

```
cd family-hub
sudo docker compose stop
sudo tar czf ../family-hub-backup.tar.gz data
sudo docker compose start
```

Keep backups private. The `data` folder holds your iCloud, Paprika and Home Assistant sign-in details in readable form, along with any insurance documents. **Never send anyone your `data` folder.**

## If something goes wrong

See what it says:

```
sudo docker logs family-hub --tail 50
```

Forgotten password, with the person's name in place of `NAME`:

```
sudo docker exec -it family-hub python people.py NAME
```

Remove it, keeping your data (run this in the `family-hub` folder):

```
sudo docker compose down
```

The version number is at the bottom of Settings. Please include it if you report a problem.

This is a home-made project, shared as it is, with no guarantee. Keep a copy of anything you can't afford to lose.
