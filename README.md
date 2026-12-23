# Path Visualizer

Draw FTC autos on the field, then run them on the robot with [Pedro Pathing](https://pedropathing.com)
and Ivy commands. It has two halves:

- **The app** (`app/`): open any FTC project, draw paths, and put together a routine from paths, waits
  and your own named commands. It saves JSON files inside the project.
- **The library** (`library/`): a small Java library that turns those files into Ivy commands.

## Install the app

Download it from the [latest release](https://github.com/paipathan/PathVisualizer/releases/latest).

**Windows:** run `PathVisualizer-Setup-….exe`. Windows may warn about an unknown publisher, because the
installer isn't signed. Click **More info → Run anyway**.

**Mac** (Apple silicon and Intel): open `PathVisualizer-Mac-….dmg` and drag Path Visualizer into
Applications. The app isn't notarized by Apple, so the first time you open it macOS blocks it. Click **Done**,
then go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. You only do this
once per version.

**Updates:** when a new version is out, the app shows a notice in the corner. On Windows, **Update** installs
it and reopens the app. On a Mac it downloads the new `.dmg`, to install like the first time. **Later** hides
the notice until you open the app again. Versions before 0.1.3 don't have this, so update those by hand.

To build it from this repo instead, install [Node.js](https://nodejs.org) (LTS). On Windows, double-click
`setup.bat`. On a Mac, run `cd app && npm ci && npm run dist` and open the `.dmg` in `app/dist`.

## Set up a robot project

1. Open the app and choose the project folder (the one with `TeamCode` in it).
2. **Settings → Install dependencies**. This copies `pathviz.jar` into `TeamCode/libs` and adds it to
   `TeamCode/build.gradle`, along with Pedro Pathing 3, Ivy, NextFTC and Sloth if the project doesn't have them.
   Then click **Sync Now** in Android Studio.
3. In **Settings**, pick the alliance you draw for and enter your teleop names.
4. Implement `AutoRobot` on your robot class:

```java
public class Robot implements NextRobot, AutoRobot {
    @Override
    public void initAuto(String auto, boolean red, OpMode opMode) {
        // ... set up your hardware and follower ...

        AutoBuilder.configure(() -> follower).redAlliance(() -> red);
        NamedCommands.register("Intake", () -> intake.run());
        NamedCommands.register("Shoot", () -> shooter.shoot());

        follower.setPose(AutoBuilder.startPose(auto));
    }
}
```

That's all with NextFTC. Every auto you draw is on the Driver Station as 🔴 and 🔵, in the "Path
Visualizer" group, the next time you install the robot app. There are no opmode files to write.

**Without NextFTC**, leave out `NextRobot` and add this inside the class. The library makes a new robot for
each run, calls `initAuto`, then `loop()` while the auto runs. `loop()` updates the follower; override it
if other things need updating too.

```java
@OpModeRegistrar
public static void autos(OpModeManager manager) {
    AutoOpModes.with(Robot::new).register(manager);
}
```

To run something between init and start, override `initLoop()`. To write an opmode yourself, call
`AutoBuilder.buildAuto("Name").schedule()` when it starts.

Commit `TeamCode/libs/pathviz.jar`, `build.gradle` and `TeamCode/src/main/resources/pathviz`, so the
whole team has them.

### AutoBuilder

| | |
|---|---|
| `configure(() -> follower)` | Call in every opmode's init |
| `.redAlliance(() -> ...)` | Whether the robot is on red. Required, unless both alliances use the same coordinates |
| `.followWith(path -> command)` | Use your own command to drive a path, for example one with stall detection |
| `.resetPoseWith(pose -> ...)` | Make every auto begin by setting the robot's pose to the start pose |
| `buildAuto("Name")` | The whole auto as a command |
| `startPose("Name")` | Where the robot starts, for the current alliance |
| `autoNames()` | Every auto in the robot app |
| `path("Name", "Path 1")`, `followPath("Name", "Path 1")` | One path, to use in your own code |

### Named commands

`NamedCommands.register("Name", () -> command)` makes a command available as a building block. The app
finds these calls in your code and lists the names. It only sees names written as plain strings; add any
others to `commands` in `pathviz/settings.json`.

- A command used as a **step** has to finish by itself, or the auto waits on it forever.
- A command on an **event marker** starts while the robot drives. It runs without its requirements, so it
  doesn't cancel the auto, and a later step doesn't cancel it either.
- An auto that uses a command you haven't registered stops during init with an error listing the names.

### Alliances

Draw each auto once, for one alliance. The library works out the other one from the season's field
(`symmetry` in `pathviz/settings.json`):

| `symmetry` | Red (x, y, heading) becomes |
|---|---|
| `rotate` (BioBuzz) | (144 − x, 144 − y, heading + 180°) |
| `mirrorX` | (144 − x, y, 180° − heading) |
| `mirrorY` | (x, 144 − y, −heading) |
| `none` | unchanged |

**Settings → Autos are drawn for** switches sides. It redraws every auto for the other alliance, so they
still do the same on the robot. The alliance is read when you call `buildAuto` or `startPose`, so call
them again if it changes during init.

### Good to know

- Autos are part of the robot app, so install the app on the robot again after changing one. A Sloth quick
  load isn't enough: it only replaces code.
- Every auto in the project shows up, finished or not.
- Drawn autos run through a class that is internal to NextFTC. The library is tested with 0.2.1, 0.3.0 and
  0.4.0. If a later version breaks it, the Driver Station shows a warning at startup.
- **Settings → Edit collisions** is where you draw boxes around what the robot shouldn't run into. Paths that
  would hit one, or a wall, are marked in red. It uses the robot size from Settings and only warns; it doesn't change the auto.
- Playback is an estimate from your Pedro constants; the real robot will differ a little.
- The field picture is the BioBuzz season field.

## Develop

```
cd app
npm install
npm start               # the desktop app
npm run web             # or in a browser, at http://localhost:4141
npm test
npm run dist            # the installer for the computer you're on, in app/dist
```

GitHub builds and checks both installers on every push. To release, raise the version in
`app/package.json` and push a matching tag (`v0.1.2`). That makes a draft release with both installers
and `latest.yml`, which is how the app finds updates, so leave it in. Add notes and publish it.

After changing the library, run `gradlew vendor` (`./gradlew vendor` on a Mac) in `library/` (needs a JDK). It runs the tests and puts
the new jar in `app/vendor`, which is the one the app installs.

The file format is defined in `app/lib/format.js` and read by `Settings.java` and `AutoFile.java`. Change
them together, and raise the version if older copies can't read the result.

`tools/biobuzz-import` converts the autos of the older editor that lived in the BioBuzz repo.
