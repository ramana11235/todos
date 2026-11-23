# Usability

How todos should be to use, in the web app and the TUI. Every change to how either looks or works is checked against this file before it is built, as motion is checked against `docs/animation.md`.

## Why this file exists

A feature can work and still be one nobody can find, or one that leaves me unsure whether it did anything. Each such problem looks small on its own, but most of them share a cause, and fixing the cause fixes all of them and the next one like them. This file holds those causes as principles, so a design is checked against them before it is built, and a problem found later is traced to the principle it breaks.

The principles start from Jakob Nielsen's ten usability heuristics (https://www.nngroup.com/articles/ten-usability-heuristics/), the standard list designs are judged against, each worded for todos. The principles in CLAUDE.md say what todos is for and how it should feel, such as calm and never surprising me. These say how it is used. A principle is added or changed only once I have agreed it, and each one lists the findings that showed it.

Findings come from usability runs, in which an agent that has never seen todos is given a goal in everyday words and uses the web app through screenshots alone (`npm run usability -- core`), and from my own use.

## The principles

### 1. I can always see what I chose and where a change went

After any action, the screen shows what happened: the choice I made is visibly the chosen one, and a thing that moved is shown arriving where it went, or a message says where. Nothing just vanishes. (Visibility of system status.)

Findings:
- A new Task's When starts as Today, and the Today button looks the same chosen or not, so Tasks went to Today without the person meaning them to (usability runs, laptop and phone).
- Dropping a Task on an area, scheduling it for Thursday, or bringing one back from the Logbook made it disappear from the list with no sign of where it went, or a message that named the list but not the day (usability runs).

### 2. todos speaks in my words and my calendar

Things are named and shown as I think of them, so a day can be chosen as "Thursday" and not only by working out its date on a calendar, and a list is called what I would call it. (Match between system and the real world.)

Findings:
- Asked to schedule something for Thursday or make it due by Friday, the agent had only a calendar and worked out the date from the column headings (usability runs, laptop).
- A Task ticked off by mistake could only be found by guessing it was in the Logbook (usability runs, laptop and phone).

### 3. I can always undo, go back or get out

Every change can be undone, every picker and card can be left without changing anything, and Esc, a tap outside or Back leaves without a trace. (User control and freedom.)

### 4. The same thing works the same way everywhere

A gesture, a button or a menu does what I expect from having used it somewhere else, on the laptop and on the phone. Something I can do one way on the laptop, such as dragging a Task onto an area, I can also do on the phone. (Consistency and standards, and the CLAUDE.md principle that the same thing works the same way wherever it appears.)

Findings:
- On the phone the sidebar covers the list when open, so a Task can never be dragged onto an area there, though it can on the laptop (usability runs, phone).

### 5. A slip is hard to make and easy to see

Controls that change things are hard to hit by mistake, and nothing moves under my pointer or finger between my looking and my tapping. (Error prevention.)

Findings:
- The Task card shifted down after each Task was added, so a click aimed at Deadline landed elsewhere, and on the phone the list scrolled after a card closed, so a tap meant for the top bar opened a Task (usability runs).
- In Select mode on the phone, tapping a Task's checkbox ticked it off when the person meant to select it (usability run, phone).

### 6. Everything I can do is in front of me

What I can do with a thing is shown on it in words I can read, not hidden behind a gesture I have to know, an icon I have to guess or a menu I have to think of opening. (Recognition rather than recall.)

Findings:
- A single click on a Task does nothing visible, and nothing says a double-click opens it (usability runs, laptop).
- The buttons for a Task's steps and its deadline are icons with no words, and moving a Task to a project or area is only in the "…" menu (usability runs, laptop and phone).
- Making a project or an area is only possible from "New" at the bottom of the sidebar, below every area, which I did not see (my own use).

### 7. Quick ways for when I know todos well

Keys, drags and shortcuts make frequent things fast once I know them, without being the only way to do them. (Flexibility and efficiency of use.)

### 8. Only what matters is on screen

Each screen shows what I need for what I am doing and nothing more, so what matters is not crowded out. This is the CLAUDE.md principle of calm, applied to each screen. (Aesthetic and minimalist design.)

### 9. When something goes wrong, todos says what and how to fix it

A failed change says plainly what did not happen and what I can do, and nothing I typed is lost. (Help users recognise, diagnose and recover from errors.)

Findings:
- On the phone, a tap beside an open Task's notes did not move the cursor into them, so what was typed next went onto the end of the Task's title (usability run, phone).

### 10. todos explains itself where I am

Anything that needs explaining is explained on the screen where it is needed, so I never need to read about todos elsewhere to use it. (Help and documentation.)
