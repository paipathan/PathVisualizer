package pathviz;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;

import java.util.List;
import java.util.function.Supplier;

/** Puts every drawn auto on the Driver Station. Only needed without NextFTC: see {@link AutoRobot}. */
public final class AutoOpModes {
    interface Factory {
        OpMode create(String auto, boolean red) throws Exception;
    }

    private final Supplier<? extends AutoRobot> robot;

    private AutoOpModes(Supplier<? extends AutoRobot> robot) {
        this.robot = robot;
    }

    /** The robot is made anew each time an auto is initialized. */
    public static AutoOpModes with(Supplier<? extends AutoRobot> robot) {
        return new AutoOpModes(robot);
    }

    public void register(OpModeManager manager) {
        registerAll(manager, (auto, red) -> new DrawnAuto(robot, auto, red));
    }

    /**
     * Never throws: the SDK drops exceptions from here without a word, so they go to the Driver
     * Station as warnings instead.
     */
    static void registerAll(OpModeManager manager, Factory factory) {
        List<String> autos;
        String[] teleops = {null, null};
        try {
            autos = AutoBuilder.autoNames();
            if (autos.isEmpty()) return;
        } catch (RuntimeException e) {
            warn("could not list the autos", e);
            return;
        }
        try {
            Settings settings = AutoBuilder.settings();
            teleops = new String[] {settings.redTeleop, settings.blueTeleop};
        } catch (RuntimeException e) {
            warn("could not read the settings", e);
        }
        for (String auto : autos) {
            for (boolean red : new boolean[] {true, false}) {
                try {
                    OpModeMeta meta = new OpModeMeta.Builder()
                            .setFlavor(OpModeMeta.Flavor.AUTONOMOUS)
                            .setSource(OpModeMeta.Source.ANDROID_STUDIO)
                            .setGroup("Path Visualizer")
                            .setName((red ? "\uD83D\uDD34 " : "\uD83D\uDD35 ") + auto)
                            .setTransitionTarget(teleops[red ? 0 : 1])
                            .build();
                    manager.register(meta, factory.create(auto, red));
                } catch (Exception | LinkageError e) {
                    warn("could not add " + auto + " to the Driver Station", e);
                }
            }
        }
    }

    static void warn(String message, Throwable e) {
        RobotLog.addGlobalWarningMessage("Path Visualizer " + message + ": " + e);
    }
}
