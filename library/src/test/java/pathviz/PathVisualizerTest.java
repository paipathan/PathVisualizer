package pathviz;

import static org.junit.Assert.*;

import com.pedropathing.algorithm.*;
import com.pedropathing.drivetrain.*;
import com.pedropathing.follower.Follower;
import com.pedropathing.ivy.*;
import com.pedropathing.localization.*;
import com.pedropathing.math.*;
import com.pedropathing.paths.Path;

import org.junit.*;

import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;

public class PathVisualizerTest {
    static final double EPS = 1e-6;
    final Map<String, String> files = new HashMap<>();
    final List<String> log = new ArrayList<>();
    final Sim sim = new Sim();
    Foresight foresight;
    Follower follower;
    boolean red = true;

    /** A robot that slides along whatever path it is given. */
    static class Sim implements Localizer {
        Pose pose = Pose.zero();
        Velocity velocity = Velocity.zero();
        public void setPose(Pose p) { pose = p; }
        public MotionState state() { return MotionState.ofVelocity(pose, velocity); }
        public void update() {}
        public void reset() {}
    }

    static final Drivetrain WHEELS = new Drivetrain() {
        public void drive(DrivePowers p, boolean b) {}
        public double maxScaling(DrivePowers a, DrivePowers b) { return 1; }
        public void stop() {}
        public void stop(boolean b) {}
        public Map<String, Object> debug() { return Collections.emptyMap(); }
        public double interpolateVelocity(double a, double b, double c) { return a; }
    };

    static final String POINTS = "'points':[{'name':'start','x':60,'y':10,'heading':90},{'name':'a','x':60,'y':50,'heading':0},"
            + "{'name':'c','x':20,'y':50,'heading':0},{'name':'b','x':20,'y':100,'heading':180}],";

    static String settings(String symmetry) {
        return "{'version':1,'fieldSize':144,'drawnAlliance':'red','symmetry':'" + symmetry + "','eventLeadSeconds':0}";
    }

    static String path(String name, String points, String heading, String extra) {
        return "{'name':'" + name + "','points':[" + points + "],'heading':" + heading + extra + "}";
    }

    static final String LINE = path("go", "'start','a'", "{'mode':'linear','from':'start','to':'a'}", "");

    void auto(String paths, String steps) {
        files.put("pathviz/autos/T.json", "{'version':1," + POINTS + "'paths':[" + paths + "],'steps':[" + steps + "]}");
    }

    @Before public void setUp() {
        Scheduler.reset();
        PathVisualizer.clearNamedCommands();
        files.put("pathviz/settings.json", settings("rotate"));
        PathVisualizer.readFilesWith(n -> files.containsKey(n)
                ? new ByteArrayInputStream(files.get(n).replace('\'', '"').getBytes(StandardCharsets.UTF_8)) : null);
        foresight = new Foresight(new ForesightConfig(c -> {
            c.maxAchievableForwardVelocity.set(76.0);
            c.maxAchievableStrafeVelocity.set(62.0);
            c.naturalForwardDeceleration.set(41.0);
            c.naturalStrafeDeceleration.set(64.0);
            c.linearBrakeCoefficients.set(Matrix.diag(0.05, 0.05));
            c.quadraticBrakeCoefficients.set(Matrix.diag(0.002, 0.002));
            c.headingBrakeCoefficients.set(Vector2D.cartesian(0.05, 0.008));
            c.headingFeedback.set(com.pedropathing.controllers.Controller.proportional(6));
            c.forwardTranslational.set(com.pedropathing.controllers.Controller.proportional(0.3));
            c.strafeTranslational.set(com.pedropathing.controllers.Controller.proportional(0.3));
            c.brake.set(com.pedropathing.controllers.Controller.proportional(0.01));
            c.coast.set(com.pedropathing.controllers.Controller.proportional(0.01));
        }));
        follower = new Follower(sim, WHEELS, foresight);
        PathVisualizer.configure(() -> follower, pose -> follower.setPose(pose), this::slide, () -> red);
        for (String n : new String[] {"Intake", "Shoot"}) {
            PathVisualizer.registerNamedCommand(n, com.pedropathing.ivy.commands.Commands.instant(() -> log.add(n + "@" + Math.round(at * 100))).requiring("robot"));
        }
    }

    @After public void tearDown() { PathVisualizer.readFilesWith(null); }

    double at = 0;
    final List<Double> limits = new ArrayList<>();

    /** Drives a path in 100 loops at 20 in/s. */
    Command slide(Path path) {
        int[] i = {0};
        return new CommandBuilder().requiring("drive")
                .setStart(() -> { i[0] = 0; log.add("start"); })
                .setExecute(() -> {
                    i[0]++;
                    at = i[0] / 100.0;
                    double t = path.curve.parameter(at);
                    Vector2D p = path.curve.get(t), v = path.curve.tangent(t);
                    sim.pose = new Pose(p.x(), p.y(), path.heading(t));
                    sim.velocity = new Velocity(20 * v.x(), 20 * v.y(), 0);
                    limits.add(foresight.config.maxPathSpeed.get());
                })
                .setDone(() -> i[0] >= 100);
    }

    void run(Command c) {
        c.schedule();
        for (int i = 0; i < 2000; i++) Scheduler.execute();
        assertFalse("still running", c.isScheduled());
    }

    static void assertPose(double x, double y, double deg, Pose p) {
        assertEquals(x, p.x(), EPS);
        assertEquals(y, p.y(), EPS);
        assertEquals(0, com.pedropathing.utils.Angle.normalizeSigned(p.heading() - Math.toRadians(deg)), EPS);
    }

    static String message(Runnable r) {
        try { r.run(); } catch (RuntimeException e) { return e.getMessage(); }
        throw new AssertionError("expected a failure");
    }

    @Test public void drawnAllianceIsUnchangedAndTheOtherFollowsTheSymmetry() {
        auto(LINE, "{'type':'path','name':'go','events':[]}");
        assertPose(60, 10, 90, PathVisualizer.startPose("T"));
        red = false;
        assertPose(84, 134, 270, PathVisualizer.startPose("T"));
        Path p = PathVisualizer.path("T", "go");
        assertPose(84, 94, 180, p.get(1));
        files.put("pathviz/settings.json", settings("mirrorX"));
        assertPose(84, 10, 90, PathVisualizer.startPose("T"));
        assertPose(84, 50, 180, PathVisualizer.path("T", "go").get(1));
        files.put("pathviz/settings.json", settings("mirrorY"));
        assertPose(60, 134, 270, PathVisualizer.startPose("T"));
        files.put("pathviz/settings.json", settings("none"));
        assertPose(60, 10, 90, PathVisualizer.startPose("T"));
    }

    @Test public void drawingForBlueFlipsRed() {
        files.put("pathviz/settings.json", settings("rotate").replace("'red'", "'blue'"));
        auto(LINE, "{'type':'path','name':'go'}");
        assertPose(84, 134, 270, PathVisualizer.startPose("T"));
    }

    @Test public void everyHeadingModeIsTheSameShapeOnBothAlliances() {
        String[] modes = {"{'mode':'linear','from':'start','to':'b'}", "{'mode':'constant','point':'a'}", "{'mode':'tangent'}",
                "{'mode':'reverseTangent'}", "{'mode':'facing','point':'c'}"};
        for (String symmetry : new String[] {"rotate", "mirrorX", "mirrorY"}) {
            files.put("pathviz/settings.json", settings(symmetry));
            for (String targets : new String[] {"", ",'headingTargets':[{'at':0.6,'degrees':200},{'at':0.3,'degrees':10}]"}) {
                for (String mode : modes) {
                    auto(path("go", "'start','a','c','b'", mode, targets), "{'type':'path','name':'go'}");
                    red = true;
                    Path mine = PathVisualizer.path("T", "go");
                    red = false;
                    Path theirs = PathVisualizer.path("T", "go");
                    for (double t = 0; t <= 1; t += 0.05) {
                        Pose p = mine.get(t);
                        double d = Math.toDegrees(p.heading());
                        if (symmetry.equals("rotate")) assertPose(144 - p.x(), 144 - p.y(), d + 180, theirs.get(t));
                        if (symmetry.equals("mirrorX")) assertPose(144 - p.x(), p.y(), 180 - d, theirs.get(t));
                        if (symmetry.equals("mirrorY")) assertPose(p.x(), 144 - p.y(), -d, theirs.get(t));
                    }
                }
            }
        }
    }

    @Test public void headingTargetsAreReached() {
        auto(path("go", "'start','a'", "{'mode':'linear','from':'start','to':'a'}", ",'headingTargets':[{'at':0.5,'degrees':200}]"), "");
        Path p = PathVisualizer.path("T", "go");
        assertPose(60, 30, 200, p.get(0.5));
        assertPose(60, 50, 0, p.get(1));
    }

    @Test public void runsStepsInOrderWithMarkersAtTheirPlace() {
        auto(LINE, "{'type':'command','name':'Intake'},{'type':'path','name':'go','events':[{'type':'marker','at':0.75,'command':'Shoot'},"
                + "{'type':'marker','at':0.25,'command':'Intake'}]},{'type':'wait','seconds':0},{'type':'command','name':'Shoot'}");
        run(PathVisualizer.buildAuto("T"));
        assertEquals("[Intake@0, start, Intake@25, Shoot@75, Shoot@100]", log.toString());
    }

    @Test public void aCommandStillRunningStartsOverWhenUsedAgain() {
        int[] loops = {0};
        PathVisualizer.registerNamedCommand("Slow", new CommandBuilder()
                .setStart(() -> { loops[0] = 0; log.add("on"); })
                .setExecute(() -> loops[0]++)
                .setDone(() -> loops[0] >= 80)
                .setEnd(end -> log.add(end + " " + loops[0])));
        auto(LINE, "{'type':'path','name':'go','events':[{'type':'marker','at':0.5,'command':'Slow'}]},"
                + "{'type':'command','name':'Slow'},{'type':'command','name':'Slow'},{'type':'command','name':'Shoot'}");
        run(PathVisualizer.buildAuto("T"));
        assertEquals(8, log.size());
        assertTrue(log.toString(), log.get(2).startsWith("INTERRUPTED"));
        log.remove(2);
        assertEquals("[start, on, on, NATURALLY 80, on, NATURALLY 80, Shoot@100]", log.toString());
    }

    @Test public void aCommandGroupCanBeUsedMoreThanOnce() {
        PathVisualizer.registerNamedCommand("Both", com.pedropathing.ivy.groups.Groups.sequential(
                com.pedropathing.ivy.commands.Commands.instant(() -> log.add("one")), com.pedropathing.ivy.commands.Commands.instant(() -> log.add("two"))));
        auto(LINE, "{'type':'command','name':'Both'},{'type':'command','name':'Both'}");
        run(PathVisualizer.buildAuto("T"));
        run(PathVisualizer.buildAuto("T"));
        assertEquals("[one, two, one, two, one, two, one, two]", log.toString());
    }

    @Test public void aMarkerAtTheVeryEndStillFires() {
        auto(LINE, "{'type':'path','name':'go','events':[{'type':'marker','at':1,'command':'Shoot'}]}");
        run(PathVisualizer.buildAuto("T"));
        assertEquals("[start, Shoot@100]", log.toString());
    }

    @Test public void zonesLimitSpeedAndPutItBack() {
        double normal = foresight.config.maxPathSpeed.get();
        auto(LINE, "{'type':'path','name':'go','events':[{'type':'zone','from':0.4,'to':0.6,'speed':0.5}]}");
        run(PathVisualizer.buildAuto("T"));
        assertEquals(normal, limits.get(30), 0);
        assertEquals(0.5, limits.get(50), 0);
        assertEquals(normal, limits.get(70), 0);
        assertEquals(normal, foresight.config.maxPathSpeed.get(), 0);
    }

    @Test public void cancellingInAZonePutsTheSpeedBack() {
        double normal = foresight.config.maxPathSpeed.get();
        auto(LINE, "{'type':'path','name':'go','events':[{'type':'zone','from':0,'to':1,'speed':0.5}]}");
        Command c = PathVisualizer.buildAuto("T");
        c.schedule();
        for (int i = 0; i < 20; i++) Scheduler.execute();
        assertEquals(0.5, foresight.config.maxPathSpeed.get(), 0);
        c.cancel();
        Scheduler.execute();
        assertEquals(normal, foresight.config.maxPathSpeed.get(), 0);
    }

    @Test public void startsAtTheStartPose() {
        auto(LINE, "{'type':'command','name':'Shoot'}");
        red = false;
        Command auto = PathVisualizer.buildAuto("T");
        assertPose(84, 134, 270, follower.pose()); // already on init
        sim.pose = new Pose(1, 2, 3); // moved before the start
        run(auto);
        assertPose(84, 134, 270, follower.pose());
    }

    @Test public void canLeaveThePoseAlone() {
        auto(LINE, "{'type':'command','name':'Shoot'}");
        sim.pose = new Pose(1, 2, 0);
        run(PathVisualizer.buildAuto("T", false));
        assertPose(1, 2, 0, follower.pose());
        auto(LINE, "");
        run(PathVisualizer.buildAuto("T", false));
        assertPose(1, 2, 0, follower.pose());
    }

    @Test public void setsThePoseTheRobotsOwnWay() {
        auto(LINE, "");
        List<Pose> reset = new ArrayList<>();
        PathVisualizer.configure(() -> follower, reset::add, this::slide, () -> false);
        run(PathVisualizer.buildAuto("T"));
        assertEquals(2, reset.size());
        assertPose(84, 134, 270, reset.get(0));
        assertPose(84, 134, 270, reset.get(1));
        assertPose(0, 0, 0, follower.pose());
    }

    @Test public void aMistakeLeavesThePoseAlone() {
        auto(LINE, "{'type':'command','name':'Climb'}");
        message(() -> PathVisualizer.buildAuto("T"));
        assertPose(0, 0, 0, follower.pose());
    }

    @Test public void doesNothingUntilScheduledAndRunsBesideOtherCommands() {
        auto(LINE, "{'type':'path','name':'go'},{'type':'command','name':'Shoot'}");
        Command auto = PathVisualizer.buildAuto("T");
        int[] ticks = {0};
        com.pedropathing.ivy.commands.Commands.infinite(() -> ticks[0]++).schedule();
        for (int i = 0; i < 10; i++) Scheduler.execute();
        assertEquals("[]", log.toString());
        run(auto);
        assertEquals("[start, Shoot@100]", log.toString());
        assertTrue("the other command kept going", ticks[0] > 1000);
    }

    @Test public void listsAutosInAnApk() throws Exception {
        File dir = new File(System.getProperty("java.io.tmpdir"), "~~a b+c==" + System.nanoTime());
        assertTrue(dir.mkdir());
        File apk = new File(dir, "base.apk");
        try (ZipOutputStream zip = new ZipOutputStream(new FileOutputStream(apk))) {
            for (String n : new String[] {"pathviz/settings.json", "pathviz/autos/Two Tip.json", "pathviz/autos/garden.json",
                    "pathviz/autos/old/Nested.json", "pathviz/autos/readme.txt", "assets/x.json"}) zip.putNextEntry(new ZipEntry(n));
        }
        try {
            assertEquals(Arrays.asList("garden", "Two Tip"), PathVisualizer.autosBeside(new URL("jar:" + apk.toURI() + "!/pathviz/settings.json")));
        } finally {
            assertTrue(apk.delete() && dir.delete()); // also proves the file was closed
        }
    }

    @Test public void listsAutosInAFolder() {
        assertEquals(Arrays.asList("Alpha 2", "beta"), PathVisualizer.autoNames());
    }

    @Test public void explainsMistakes() {
        auto(LINE, "{'type':'command','name':'Climb'},{'type':'path','name':'go','events':[{'type':'marker','at':0.5,'command':'Wave'}]}");
        String m = message(() -> PathVisualizer.buildAuto("T"));
        assertTrue(m, m.contains("[Climb, Wave]") && m.contains("[Intake, Shoot]"));
        assertTrue(message(() -> PathVisualizer.registerNamedCommand(" ", Command.NOOP)).contains("name"));
        assertTrue(message(() -> PathVisualizer.registerNamedCommand("Climb", null)).contains("Climb"));
        assertTrue(message(() -> PathVisualizer.buildAuto("Nope")).contains("pathviz/autos/Nope.json"));
        assertTrue(message(() -> PathVisualizer.configure(() -> follower, pose -> {}, this::slide, null)).contains("alliance"));
        assertTrue(message(() -> PathVisualizer.configure(() -> follower, pose -> {}, null, () -> true)).contains("follow paths"));
        assertTrue(message(() -> PathVisualizer.configure(() -> follower, null, this::slide, () -> true)).contains("pose"));
        assertTrue(message(() -> PathVisualizer.configure(null, pose -> {}, this::slide, () -> true)).contains("follower"));
        auto(LINE, "{'type':'path','name':'gone'}");
        assertTrue(message(() -> PathVisualizer.buildAuto("T")).contains("gone"));
        files.put("pathviz/autos/T.json", "{'version':1,\n'points':[,]}");
        m = message(() -> PathVisualizer.buildAuto("T"));
        assertTrue(m, m.contains("T.json") && m.contains("line 2"));
        files.put("pathviz/autos/T.json", "{'version':2}");
        assertTrue(message(() -> PathVisualizer.buildAuto("T")).contains("version 2"));
    }
}
