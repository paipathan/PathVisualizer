package pathviz;

import com.pedropathing.follower.Follower;
import com.pedropathing.ivy.Command;
import com.pedropathing.ivy.CommandBuilder;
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
import java.util.TreeSet;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Builds Ivy commands from the autos drawn in the Path Visualizer app.
 *
 * <pre>
 * AutoBuilder.configure(() -&gt; follower)
 *         .redAlliance(() -&gt; alliance == Alliance.RED);
 * NamedCommands.register("Intake", () -&gt; intake.on());
 *
 * follower.setPose(AutoBuilder.startPose("TwoTip"));
 * AutoBuilder.buildAuto("TwoTip").schedule();
 * </pre>
 *
 * Configure and register in every opmode's init: the settings are static, so they otherwise still
 * point at the previous opmode's hardware. The alliance is read when an auto, path or start pose
 * is asked for, so ask again if the alliance changes.
 */
public final class AutoBuilder {
    /** How the library reaches the robot. Every call takes effect immediately. */
    public static final class Config {
        private final Supplier<Follower> follower;
        private BooleanSupplier red;
        private Function<Path, Command> follow;
        private Consumer<Pose> resetPose;

        private Config(Supplier<Follower> follower) {
            this.follower = follower;
            this.follow = path -> new CommandBuilder()
                    .setStart(() -> follower.get().follow(path))
                    .setDone(() -> follower.get().atParametricEnd());
        }

        /** Whether the robot is on the red alliance. Needed unless the project's symmetry is "none". */
        public Config redAlliance(BooleanSupplier red) {
            this.red = red;
            return this;
        }

        /** The command that drives a path, if yours does more than Pedro's (stall detection, say). */
        public Config followWith(Function<Path, Command> follow) {
            this.follow = follow;
            return this;
        }

        /** Makes every auto begin by setting the robot's pose to the auto's start pose. */
        public Config resetPoseWith(Consumer<Pose> resetPose) {
            this.resetPose = resetPose;
            return this;
        }
    }

    private static Config config;
    private static Function<String, InputStream> files = AutoBuilder::resource;

    private AutoBuilder() {}

    /** Starts a fresh configuration. The follower is asked for each time it is needed. */
    public static Config configure(Supplier<Follower> follower) {
        if (follower == null) throw new IllegalArgumentException("AutoBuilder needs a follower");
        config = new Config(follower);
        return config;
    }

    /** The whole auto. Fails right away, listing them, if it uses commands that are not registered. */
    public static Command buildAuto(String auto) {
        Config c = config();
        Settings settings = settings();
        AutoFile file = load(auto, settings);
        requireCommands(file);

        List<Command> steps = new ArrayList<>();
        if (c.resetPose != null) {
            Pose start = file.startPose();
            steps.add(Commands.instant(() -> c.resetPose.accept(start)));
        }
        for (AutoFile.Step s : file.steps) {
            switch (s.type) {
                case "path":
                    Path path = file.paths.get(s.name);
                    steps.add(PathEvents.wrap(c.follow.apply(path), c.follower, path, s.events, settings.eventLeadSeconds));
                    break;
                case "command":
                    steps.add(NamedCommands.create(s.name));
                    break;
                default:
                    steps.add(Commands.waitMs(s.seconds * 1000));
            }
        }
        if (steps.isEmpty()) return Commands.instant(() -> {});
        return Groups.sequential(steps.toArray(new Command[0]));
    }

    /** Where the robot starts the auto, for the current alliance. */
    public static Pose startPose(String auto) {
        return load(auto, settings()).startPose();
    }

    /** One path of an auto, for the current alliance, to use in commands of your own. */
    public static Path path(String auto, String path) {
        Path found = load(auto, settings()).paths.get(path);
        if (found == null) throw new IllegalArgumentException(auto + " has no path named " + path);
        return found;
    }

    /** Drives one path of an auto, without its markers and speed zones. */
    public static Command followPath(String auto, String path) {
        return config().follow.apply(path(auto, path));
    }

    /** The names of all autos built into the robot app, in alphabetical order. */
    public static List<String> autoNames() {
        URL settings = AutoBuilder.class.getClassLoader().getResource("pathviz/settings.json");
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
        if (config == null) throw new IllegalStateException("Call AutoBuilder.configure(...) in init before using autos");
        return config;
    }

    static void updateFollower() {
        config().follower.get().update();
    }

    static Settings settings() {
        return new Settings(read("settings.json"));
    }

    private static AutoFile load(String auto, Settings settings) {
        Config c = config();
        // Guessing here would drive the wrong half of the field.
        if (c.red == null && settings.symmetry != Settings.Symmetry.NONE) {
            throw new IllegalStateException("AutoBuilder does not know the alliance. Add .redAlliance(() -> ...) to AutoBuilder.configure(...)");
        }
        boolean red = c.red == null ? settings.drawnRed : c.red.getAsBoolean();
        return new AutoFile(auto, read("autos/" + auto + ".json"), settings.poses(red));
    }

    private static void requireCommands(AutoFile file) {
        Set<String> missing = new TreeSet<>();
        for (AutoFile.Step s : file.steps) {
            if (s.type.equals("command") && !NamedCommands.has(s.name)) missing.add(s.name);
            for (AutoFile.Event e : s.events) if (!e.zone && !NamedCommands.has(e.command)) missing.add(e.command);
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException(file.name + " uses commands that are not registered: " + missing
                    + ". Registered: " + NamedCommands.names());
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
        InputStream in = AutoBuilder.class.getClassLoader().getResourceAsStream(name);
        ClassLoader context = Thread.currentThread().getContextClassLoader();
        return in == null && context != null ? context.getResourceAsStream(name) : in;
    }

    /** For tests: read files from somewhere other than the app's resources. */
    static void readFilesWith(Function<String, InputStream> source) {
        files = source == null ? AutoBuilder::resource : source;
    }
}
