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
2. **Settings → Install dependencies**. This copies the library into `TeamCode/libs/pathviz` and adds it to
   `TeamCode/build.gradle`, along with Pedro Pathing 3, Ivy, NextFTC and Sloth if the project doesn't have them.
   Then click **Sync Now** in Android Studio.
3. In **Settings**, pick the alliance you draw for.
4. Where your robot gets ready for an auto, tell the library about your follower and commands:

```java
public void initAuto(boolean red) {
    // ... set up your hardware and follower ...

    PathVisualizer.configure(
            () -> follower,
            pose -> follower.setPose(pose), // or your own method, like drivetrain::setPose
            path -> PedroCommands.follow(follower, path), // or your own follow command
            () -> red);
    PathVisualizer.registerNamedCommand("Intake", intake.run());
    PathVisualizer.registerNamedCommand("Shoot", shooter.shoot());
}
```

## Run an auto

`PathVisualizer.buildAuto("Two Tip")` gives you the whole auto as one Ivy command. Nothing runs until
you schedule it, so the opmode is yours: name it how you like, and run anything else you want next to the auto.
Build it on init, which takes a moment and reports mistakes, and schedule it on start.

**You don't set the start pose yourself.** `buildAuto` puts the robot at the auto's start pose, and the auto
does it again as it starts. For an auto that carries on from another one, or runs in teleop, use
`buildAuto("Two Tip", false)` to leave the pose alone.

**With NextFTC:**

```java
public abstract class TwoTip extends NextOpMode {
    private final Command auto;

    protected TwoTip(Robot robot, boolean red) {
        super(robot, BulkReadHook.INSTANCE);
        robot.initAuto(red);
        auto = PathVisualizer.buildAuto("Two Tip");
    }

    @Override
    public void start() {
        auto.schedule();
    }

    @NextAutonomous(name = "Two Tip Red")
    public static class Red extends TwoTip {
        public Red(Robot robot) { super(robot, true); }
    }

    @NextAutonomous(name = "Two Tip Blue")
    public static class Blue extends TwoTip {
        public Blue(Robot robot) { super(robot, false); }
    }
}
```

NextFTC runs the commands. Update the follower in your robot or drivetrain's `periodic()`.

**Without NextFTC**, update the follower and run the commands yourself:

```java
@Autonomous(name = "Two Tip Red")
public class TwoTipRed extends OpMode {
    private Robot robot;
    private Command auto;

    @Override
    public void init() {
        Scheduler.reset();
        robot = new Robot(hardwareMap);
        robot.initAuto(true);
        auto = PathVisualizer.buildAuto("Two Tip");
    }

    @Override
    public void start() {
        auto.schedule();
    }

    @Override
    public void loop() {
        robot.follower.update();
        Scheduler.execute();
        // anything else you want running during the auto
    }
}
```

The auto is a normal command, so it also works inside your own groups, and `auto.cancel()` stops it.

Commit `TeamCode/libs/pathviz`, `build.gradle` and `TeamCode/src/main/resources/pathviz`, so the
whole team has them.

### PathVisualizer

Hover over any of these in Android Studio to see what it does and what each parameter is.

| | |
|---|---|
| `configure(() -> follower, pose -> ..., path -> command, () -> red)` | Your follower, a method that sets the robot's pose, the command that drives a path, and whether the robot is on red. Call it in every opmode's init. The command has to finish by itself at the end of the path; `PedroCommands.follow(follower, path)` from Ivy does |
| `buildAuto("Name")` | The whole auto as a command, for you to schedule. Sets the start pose |
| `buildAuto("Name", false)` | The same, without setting the pose |
| `startPose("Name")` | Where the robot starts, for the current alliance |
| `autoNames()` | Every auto in the robot app |
| `path("Name", "Path 1")`, `followPath("Name", "Path 1")` | One path, to use in your own code |

### Named commands

`PathVisualizer.registerNamedCommand("Name", command)` makes a command available as a building block. The app
finds these calls in your code and lists the names. It only sees names written as plain strings; add any
others to `commands` in `pathviz/settings.json`.

- A command used as a **step** has to finish by itself, or the auto waits on it forever.
- A command on an **event marker** starts while the robot drives. It runs without its requirements, so it
  doesn't cancel the auto, and a later step doesn't cancel it either.
- An auto can use a command any number of times. If it's still running when the auto uses it again, it starts over.
- Register commands in every opmode's init, after your hardware is set up.
- An auto that uses a command you haven't registered makes `buildAuto` stop with an error listing the names.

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
- Opmodes use an auto by its name, so if you rename one in the app, change it in your code too.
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
