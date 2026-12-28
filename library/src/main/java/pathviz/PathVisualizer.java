package pathviz;

import com.pedropathing.follower.Follower;
import com.pedropathing.ivy.Command;
import com.pedropathing.ivy.commands.Commands;
import com.pedropathing.ivy.groups.Groups;
import com.pedropathing.math.Pose;
import com.pedropathing.paths.Path;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Turns the autos drawn in the Path Visualizer app into Ivy commands, for opmodes of your own.
 *
 * <pre>
 * // init
 * PathVisualizer.configure(
 *         () -&gt; follower,
 *         pose -&gt; follower.setPose(pose),
 *         path -&gt; PedroCommands.follow(follower, path),
 *         () -&gt; red);
 * PathVisualizer.registerNamedCommand("Intake", intake.on());
 * Command auto = PathVisualizer.buildAuto("Two Tip");
 *
 * // start
 * auto.schedule();
 * </pre>
 *
 * <p>Nothing runs by itself: the opmode schedules the command, updates the follower and runs the Ivy
 * scheduler (NextFTC does the last one).
 *
 * <p>Configure and register commands in every opmode's init: the settings are static, so they otherwise still
 * point at the previous opmode's hardware. The alliance is read when an auto, path or start pose
 * is asked for, so ask again if the alliance changes.
 */
public final class PathVisualizer {
    private static final class Config {
        final Supplier<Follower> follower;
        final Consumer<Pose> setPose;
        final Function<Path, Command> follow;
        final BooleanSupplier red;

        Config(Supplier<Follower> follower, Consumer<Pose> setPose, Function<Path, Command> follow, BooleanSupplier red) {
            this.follower = follower;
            this.setPose = setPose;
            this.follow = follow;
            this.red = red;
        }
    }

    private static final Map<String, NamedCommand> COMMANDS = new TreeMap<>();
    private static Config config;
    private static Function<String, InputStream> files = PathVisualizer::resource;

    private PathVisualizer() {}

    /**
     * Tells the library about your robot. Call it in every opmode's init, before anything else here. It
     * replaces the previous configuration.
     *
     * <pre>
     * PathVisualizer.configure(
     *         () -&gt; follower,
     *         pose -&gt; follower.setPose(pose),
     *         path -&gt; PedroCommands.follow(follower, path),
     *         () -&gt; alliance == Alliance.RED);
     * </pre>
     *
     * @param follower returns the robot's Pedro follower. Asked each time the follower is needed
     * @param setPose sets the robot's current pose to the one it is given: Pedro's
     *         {@code follower.setPose}, or your own method, such as {@code drivetrain::setPose}.
     *         {@link #buildAuto(String)} uses it to put the robot at the auto's start pose
     * @param follow given a path, returns the command that drives it: Ivy's
     *         {@code PedroCommands.follow}, or your own. The command has to finish by itself at the end
     *         of the path, or the auto never gets to the next step
     * @param red returns true if the robot is on the red alliance, false for blue. Asked each time an
     *         auto, path or start pose is requested
     * @throws IllegalArgumentException if any of them is null
     */
    public static void configure(Supplier<Follower> follower, Consumer<Pose> setPose, Function<Path, Command> follow, BooleanSupplier red) {
        if (follower == null) throw new IllegalArgumentException("PathVisualizer needs a follower");
        if (setPose == null) throw new IllegalArgumentException("PathVisualizer needs a method to set the robot's pose");
        if (follow == null) throw new IllegalArgumentException("PathVisualizer needs a command to follow paths with");
        if (red == null) throw new IllegalArgumentException("PathVisualizer needs to know the alliance");
        config = new Config(follower, setPose, follow, red);
    }

    /**
     * Makes a command available to autos under a name. Call it in every opmode's init, after your
     * hardware is set up and before building an auto. Registering a name again replaces it.
     *
     * <pre>PathVisualizer.registerNamedCommand("Shoot", shooter.shoot());</pre>
     *
     * <p>As a step, the command has to finish by itself, or the auto never gets to the next step. On
     * an event marker it runs while the robot drives, without its requirements, so it cannot cancel
     * the auto.
     *
     * @param name the name shown in the app. Write it as a plain string, or the app cannot find it
     * @param command the command to run. An auto can use it any number of times; if it is still
     *         running when the auto uses it again, it starts over
     * @throws IllegalArgumentException if the name is empty or the command is null
     */
    public static void registerNamedCommand(String name, Command command) {
        if (name == null || name.trim().isEmpty()) throw new IllegalArgumentException("A named command needs a name");
        if (command == null) throw new IllegalArgumentException("Named command \"" + name + "\" has no command");
        COMMANDS.put(name, new NamedCommand(command));
    }

    /**
     * Builds a whole auto as one command, for the current alliance. Call it in init, then schedule the
     * command when the opmode starts. It drives the paths and runs the commands, waits, event markers
     * and speed zones drawn in the app, in order.
     *
     * <p>This also sets the robot's pose to the auto's start pose: right away, and again when the
     * command starts. Use {@link #buildAuto(String, boolean)} to leave the pose alone.
     *
     * @param auto the auto's name, exactly as in the app, such as {@code "Two Tip"}
     * @return the auto. Nothing runs until you schedule it
     * @throws IllegalStateException if {@link #configure} was not called, or the auto uses commands
     *         that are not registered with {@link #registerNamedCommand} (the message lists them)
     * @throws IllegalArgumentException if the robot app has no auto with that name
     */
    public static Command buildAuto(String auto) {
        return buildAuto(auto, true);
    }

    /**
     * Builds a whole auto as one command, like {@link #buildAuto(String)}, and lets you choose whether
     * it sets the robot's pose.
     *
     * @param auto the auto's name, exactly as in the app, such as {@code "Two Tip"}
     * @param resetPose true to set the robot's pose to the auto's start pose, now and again when the
     *         command starts. False to leave the pose alone, for an auto that carries on from another
     *         one or runs in teleop
     * @return the auto. Nothing runs until you schedule it
     * @throws IllegalStateException if {@link #configure} was not called, or the auto uses commands
     *         that are not registered with {@link #registerNamedCommand} (the message lists them)
     * @throws IllegalArgumentException if the robot app has no auto with that name
     */
    public static Command buildAuto(String auto, boolean resetPose) {
        Config c = config();
        Settings settings = settings();
        AutoFile file = load(auto, settings);
        requireCommands(file);

        List<Command> steps = new ArrayList<>();
        if (resetPose) steps.add(Commands.instant(() -> c.setPose.accept(file.startPose())));
        for (AutoFile.Step s : file.steps) {
            switch (s.type) {
                case "path":
                    Path path = file.paths.get(s.name);
                    steps.add(PathEvents.wrap(c.follow.apply(path), c.follower, path, s.events, settings.eventLeadSeconds));
                    break;
                case "command":
                    steps.add(namedCommand(s.name));
                    break;
                default:
                    steps.add(Commands.waitMs(s.seconds * 1000));
            }
        }
        if (resetPose) c.setPose.accept(file.startPose());
        if (steps.isEmpty()) return Commands.instant(() -> {});
        return Groups.sequential(steps.toArray(new Command[0]));
    }

    /**
     * Returns where the robot starts an auto, for the current alliance. It only looks the pose up;
     * {@link #buildAuto(String)} is what sets it.
     *
     * @param auto the auto's name, exactly as in the app
     * @return the start pose in Pedro's field coordinates: x and y in inches, heading in radians
     * @throws IllegalStateException if {@link #configure} was not called
     * @throws IllegalArgumentException if the robot app has no auto with that name
     */
    public static Pose startPose(String auto) {
        return load(auto, settings()).startPose();
    }

    /**
     * Returns one path of an auto, for the current alliance, to use in commands of your own.
     *
     * @param auto the auto's name, exactly as in the app
     * @param path the path's name within that auto, such as {@code "Path 1"}
     * @return the Pedro path, without its event markers and speed zones
     * @throws IllegalStateException if {@link #configure} was not called
     * @throws IllegalArgumentException if there is no such auto, or it has no path with that name
     */
    public static Path path(String auto, String path) {
        Path found = load(auto, settings()).paths.get(path);
        if (found == null) throw new IllegalArgumentException(auto + " has no path named " + path);
        return found;
    }

    /**
     * Builds a command that drives one path of an auto, for the current alliance. It uses the follow
     * command given to {@link #configure}, does not set the robot's pose, and leaves out the path's
     * event markers and speed zones.
     *
     * @param auto the auto's name, exactly as in the app
     * @param path the path's name within that auto, such as {@code "Path 1"}
     * @return the command. Nothing runs until you schedule it
     * @throws IllegalStateException if {@link #configure} was not called
     * @throws IllegalArgumentException if there is no such auto, or it has no path with that name
     */
    public static Command followPath(String auto, String path) {
        return config().follow.apply(path(auto, path));
    }

    /**
     * Lists every auto built into the robot app, for example to choose one during init. Works before
     * {@link #configure}.
     *
     * @return the names in alphabetical order, each usable with {@link #buildAuto(String)}. Empty if
     *         the project has no autos
     */
    public static List<String> autoNames() {
        URL settings = PathVisualizer.class.getClassLoader().getResource("pathviz/settings.json");
        return settings == null ? new ArrayList<>() : autosBeside(settings);
    }

    /**
     * Resources can be opened by name but not listed, so this lists where they are stored: the
     * app's own APK on the robot, or a folder in tests.
     */
    static List<String> autosBeside(URL settings) {
        List<String> names = new ArrayList<>();
        String url = settings.toString();
        try {
            if (url.startsWith("jar:")) {
                File apk = new File(new URI(url.substring("jar:".length(), url.lastIndexOf("!/"))));
                try (ZipFile zip = new ZipFile(apk)) {
                    for (ZipEntry e : Collections.list(zip.entries())) {
                        if (e.getName().startsWith("pathviz/autos/")) addName(names, e.getName().substring("pathviz/autos/".length()));
                    }
                }
            } else {
                String[] found = new File(new File(new URI(url)).getParentFile(), "autos").list();
                if (found != null) for (String file : found) addName(names, file);
            }
        } catch (Exception e) {
            throw new IllegalStateException("Could not list the autos in " + url, e);
        }
        Collections.sort(names, String.CASE_INSENSITIVE_ORDER);
        return names;
    }

    private static void addName(List<String> names, String file) {
        if (file.endsWith(".json") && file.indexOf('/') < 0) names.add(file.substring(0, file.length() - ".json".length()));
    }

    private static Config config() {
        if (config == null) throw new IllegalStateException("Call PathVisualizer.configure(...) in init before using autos");
        return config;
    }

    static Settings settings() {
        return new Settings(read("settings.json"));
    }

    private static AutoFile load(String auto, Settings settings) {
        Config c = config();
        boolean red = c.red.getAsBoolean();
        return new AutoFile(auto, read("autos/" + auto + ".json"), settings.poses(red));
    }

    static Command namedCommand(String name) {
        return COMMANDS.get(name).use();
    }

    /** For tests: forget every registered command. */
    static void clearNamedCommands() {
        COMMANDS.clear();
    }

    private static void requireCommands(AutoFile file) {
        Set<String> missing = new TreeSet<>();
        for (AutoFile.Step s : file.steps) {
            if (s.type.equals("command") && !COMMANDS.containsKey(s.name)) missing.add(s.name);
            for (AutoFile.Event e : s.events) if (!e.zone && !COMMANDS.containsKey(e.command)) missing.add(e.command);
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException(file.name + " uses commands that are not registered: " + missing
                    + ". Registered: " + COMMANDS.keySet());
        }
    }

    // ---- files ----------------------------------------------------------------

    @SuppressWarnings("unchecked")
    private static Map<String, Object> read(String file) {
        try (InputStream in = files.apply("pathviz/" + file)) {
            if (in == null) {
                throw new IllegalArgumentException("No pathviz/" + file + " in the robot app. Check the name, then rebuild and "
                        + "install the app; autos are part of the build.");
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            Object json;
            try {
                json = Json.parse(out.toString("UTF-8"));
            } catch (IllegalArgumentException e) {
                throw new IllegalStateException("pathviz/" + file + " is not valid JSON: " + e.getMessage(), e);
            }
            if (!(json instanceof Map)) throw new IllegalStateException("pathviz/" + file + " should hold a JSON object");
            return (Map<String, Object>) json;
        } catch (IOException e) {
            throw new IllegalStateException("Could not read pathviz/" + file, e);
        }
    }

    private static InputStream resource(String name) {
        InputStream in = PathVisualizer.class.getClassLoader().getResourceAsStream(name);
        ClassLoader context = Thread.currentThread().getContextClassLoader();
        return in == null && context != null ? context.getResourceAsStream(name) : in;
    }

    /** For tests: read files from somewhere other than the app's resources. */
    static void readFilesWith(Function<String, InputStream> source) {
        files = source == null ? PathVisualizer::resource : source;
    }
}
