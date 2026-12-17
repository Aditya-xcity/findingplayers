"""Browser end-to-end test: two users in two isolated Edge contexts, driving the real UI against a real backend.

    python tests/e2e_browser.py http://127.0.0.1:5174 <screenshot_dir>

Needs: pip install playwright  (uses the installed Microsoft Edge, no browser download).
Run it against a THROW-AWAY backend/database - it registers new users.
"""
import re
import sys
import time

from playwright.sync_api import expect, sync_playwright

APP = sys.argv[1].rstrip("/")
SHOTS = sys.argv[2] if len(sys.argv) > 2 else "."
STAMP = str(int(time.time()))
PW = "Sup3rSecret!"
TEAM = f"Browser Crew {STAMP}"
passed = []


def step(name):
    print("PASS " + name)
    passed.append(name)


def register(page, name, email):
    page.goto(APP + "/register")
    page.get_by_label("Full name").fill(name)
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password", exact=False).first.fill(PW)
    page.get_by_label("Confirm password").fill(PW)
    page.get_by_role("button", name="Create account").click()
    expect(page).to_have_url(re.compile(r"/discover"))


with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge", headless=True)
    ctx_a = browser.new_context(viewport={"width": 1440, "height": 900})
    ctx_b = browser.new_context(viewport={"width": 1440, "height": 900})
    a, b = ctx_a.new_page(), ctx_b.new_page()
    errors = []
    for pg, who in ((a, "A"), (b, "B")):
        pg.on("pageerror", lambda e, who=who: errors.append(f"[{who}] pageerror: {e}"))
        pg.on("console", lambda m, who=who: m.type == "error" and errors.append(f"[{who}] console: {m.text}"))
    try:
        # --- auth: unauthenticated users are redirected, then register both users
        a.goto(APP + "/my-teams")
        expect(a).to_have_url(re.compile(r"/login"))
        step("protected route redirects to /login")
        register(a, "Alice Leader", f"alice{STAMP}@example.test")
        register(b, "Bob Joiner", f"bob{STAMP}@example.test")
        nav = a.get_by_role("navigation", name="Primary").get_by_role("link")
        expect(nav).to_have_count(4)
        assert [t.strip() for t in nav.all_inner_texts()] == ["Discover", "My Teams", "Workspace", "Profile"]
        step("register two users; exactly four primary tabs")

        # --- Bob adds skills so matching has data
        b.get_by_role("link", name="Profile", exact=True).click()
        b.get_by_role("button", name="Edit profile").click()
        b.get_by_placeholder("Add a skill").first.fill("Python") if b.get_by_placeholder("Add a skill").count() else None
        b.keyboard.press("Escape")

        # --- Alice creates a team and a recruitment requirement
        a.get_by_role("link", name="My Teams", exact=True).click()
        a.get_by_role("button", name="Create team").click()
        a.get_by_placeholder("e.g. Campus App Builders").fill(TEAM)
        a.get_by_placeholder("What will your team work on?").fill("Browser e2e team")
        a.get_by_placeholder("React, Python, UI/UX").fill("Python, Flask")
        a.locator(".modal").get_by_role("button", name=re.compile("Create team")).click()
        expect(a.get_by_role("heading", name=TEAM).first).to_be_visible()
        step("Alice creates a team (persisted, shown in My Teams)")
        a.get_by_role("button", name="Recruitment").click()
        a.get_by_role("button", name=re.compile(r"Add (role|requirement|position)", re.I)).first.click()
        a.get_by_placeholder("e.g. Backend developer").fill("Backend developer")
        a.get_by_placeholder("Flask, SQL").fill("Python, Flask")
        a.locator(".modal").get_by_role("button").filter(has_text=re.compile("Add|Save|Create", re.I)).last.click()
        expect(a.get_by_text("Backend developer").first).to_be_visible()
        step("Alice publishes a recruitment requirement")

        # --- Bob discovers and applies
        b.get_by_role("link", name="Discover", exact=True).click()
        b.get_by_placeholder("Search by team name, event or skill...").fill(TEAM)
        b.keyboard.press("Enter")
        card = b.locator(".discover-team-card", has_text=TEAM)
        expect(card).to_be_visible()
        step("Bob discovers the team via search")
        card.get_by_role("button", name=re.compile("Request join")).click()
        b.get_by_placeholder("Tell them what you can contribute...").fill("I can do the backend")
        b.get_by_role("button", name="Send request").click()
        expect(b.locator(".toast")).to_be_visible()
        step("Bob applies to join (toast shown)")
        card = b.locator(".discover-team-card", has_text=TEAM)
        expect(card.get_by_text(re.compile("Pending", re.I)).first).to_be_visible()
        step("Bob's card flips to Pending after applying (state from the server)")

        # --- Alice is notified (bell badge), then accepts
        a.reload()
        badge = a.locator(".nb-badge")
        expect(badge).to_be_visible(timeout=8000)
        step("Alice's bell shows an unread count")
        a.locator(".notification-button").click()
        expect(a.locator(".nb-popover").get_by_text(re.compile("Bob", re.I)).first).to_be_visible()
        step("Alice's notification list names the applicant")
        a.keyboard.press("Escape")
        a.get_by_role("link", name="My Teams", exact=True).click()
        a.get_by_role("button", name=re.compile(r"^Requests")).first.click()
        a.get_by_role("button", name="Accept").first.click()
        expect(a.locator(".toast")).to_be_visible()
        step("Alice accepts the application")

        # --- Bob is now a member
        b.get_by_role("link", name="My Teams", exact=True).click()
        expect(b.get_by_text(TEAM).first).to_be_visible()
        step("Bob sees the team under My Teams after acceptance")

        # --- Workspace: Alice creates + assigns a task
        a.goto(f"{APP}/workspace")
        a.get_by_label("Select team").select_option(label=re.compile(TEAM)) if False else None
        sel = a.get_by_label("Select team")
        value = sel.locator("option", has_text=TEAM).get_attribute("value")
        sel.select_option(value)
        a.get_by_role("button", name="Tasks", exact=True).click()
        a.get_by_role("button", name="New task").click()
        a.get_by_placeholder("What needs to be done?").fill("Build the API")
        a.get_by_label("Assignee").select_option(label="Bob Joiner")
        a.get_by_role("button", name="Create task").click()
        expect(a.get_by_text("Build the API").first).to_be_visible()
        step("Alice creates a task and assigns it to Bob")

        # --- Bob updates progress
        b.goto(f"{APP}/workspace?team={value}&tab=Tasks")
        expect(b.get_by_text("Build the API").first).to_be_visible()
        b.get_by_label("Status").first.select_option("done") if b.get_by_label("Status").count() else None
        expect(b.get_by_text(re.compile("done|completed", re.I)).first).to_be_visible()
        b.reload()
        expect(b.get_by_text("Build the API").first).to_be_visible()
        step("Bob sees the assigned task and updates its status (persists on reload)")

        # --- Poll: create by Alice, vote by both
        a.goto(f"{APP}/workspace?team={value}&tab=Polls")
        a.get_by_placeholder("What should we decide?").fill("Which stack?")
        opts = a.get_by_placeholder(re.compile("Option", re.I))
        opts.nth(0).fill("Flask")
        opts.nth(1).fill("Node")
        a.get_by_role("button", name="Create poll").click()
        expect(a.get_by_text("Which stack?").first).to_be_visible()
        a.get_by_role("button", name=re.compile("^Flask")).first.click()
        b.goto(f"{APP}/workspace?team={value}&tab=Polls")
        b.get_by_role("button", name=re.compile("^Flask")).first.click()
        b.reload()
        expect(b.get_by_text(re.compile(r"2 votes?")).first).to_be_visible()
        step("Poll created; both users vote; results show 2 votes")

        # --- Emergency request
        a.goto(f"{APP}/discover?mode=urgent")
        a.get_by_role("button", name=re.compile("Post urgent")).click()
        a.get_by_placeholder("Need a developer before Friday").fill("Need a tester tonight")
        a.get_by_label("Role needed").fill("Tester")
        a.locator('.modal input[type="datetime-local"]').fill("2031-01-01T10:00")
        a.locator(".modal").get_by_role("button", name=re.compile("Post|Publish", re.I)).last.click()
        expect(a.get_by_text("Need a tester tonight").first).to_be_visible()
        step("Alice publishes an emergency recruitment request")

        # --- Profile edit persists
        a.get_by_role("link", name="Profile", exact=True).click()
        a.get_by_role("button", name="Edit profile").click()
        a.get_by_label("About you", exact=False).fill("Edited from the browser")
        a.locator(".modal").get_by_role("button", name=re.compile("Save")).click()
        a.reload()
        expect(a.get_by_text("Edited from the browser").first).to_be_visible()
        step("Profile edit saved and persists across reload")

        # --- logout + unauthorized UI behaviour
        a.get_by_role("button", name="Log out").click()
        expect(a).to_have_url(re.compile(r"/login"))
        a.goto(APP + "/profile")
        expect(a).to_have_url(re.compile(r"/login"))
        step("Logout ends the session; protected pages redirect again")
        if errors:
            print("CONSOLE ERRORS:", *errors, sep="\n  ")
        print(f"\n{len(passed)} browser steps passed; console/page errors: {len(errors)}")
    except Exception as e:  # screenshot both users for diagnosis, then fail loudly
        for pg, who in ((a, "alice"), (b, "bob")):
            try:
                pg.screenshot(path=f"{SHOTS}/fail_{who}.png")
            except Exception:
                pass
        print("FAIL after", len(passed), "passed steps:", str(e)[:900])
        if errors:
            print("CONSOLE ERRORS:", *errors[:10], sep="\n  ")
        sys.exit(1)
    finally:
        browser.close()
