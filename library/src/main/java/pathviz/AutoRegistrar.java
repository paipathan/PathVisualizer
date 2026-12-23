package pathviz;

import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegistrar;

/** Found by the SDK when the robot app starts. Adds the drawn autos if the robot uses NextFTC. */
public final class AutoRegistrar {
    private AutoRegistrar() {}

    @OpModeRegistrar
    public static void register(OpModeManager manager) {
        try {
            Class.forName("dev.nextftc.robot.opmode.NextOpMode", false, AutoRegistrar.class.getClassLoader());
        } catch (ClassNotFoundException | LinkageError e) {
            return; // no NextFTC: the team's own registrar adds them
        }
        AutoOpModes.registerAll(manager, NextFtcAutos::create);
    }
}
