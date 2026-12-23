package pathviz;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;

import dev.nextftc.robot.NextRobot;
import dev.nextftc.robot.RobotState;
import dev.nextftc.robot.opmode.BulkReadHook;
import dev.nextftc.robot.opmode.NextOpMode;

import java.lang.reflect.Constructor;

import kotlin.jvm.functions.Function0;

/**
 * Runs drawn autos on a NextFTC robot.
 *
 * <p>This jar also goes into robot apps without NextFTC, where the SDK looks at the methods of
 * every class when the app starts. A method or field that mentions a missing class would crash the
 * app, so NextFTC types may only appear inside method bodies here, or as a superclass (the SDK
 * skips those classes). That also rules out lambdas returning them. ScanSafetyTest checks this.
 */
final class NextFtcAutos {
    private NextFtcAutos() {}

    static OpMode create(String auto, boolean red) throws Exception {
        Maker maker = new Maker(auto, red);
        maker.opMode = wrap(maker);
        return maker.opMode;
    }

    /**
     * NextFTC wraps its opmodes in this class to run them. It is internal, and gained constructor
     * parameters in 0.3.0, so use Kotlin's constructor that fills in the defaults if there is one.
     */
    private static OpMode wrap(Object maker) throws Exception {
        Constructor<?>[] all = Class.forName("dev.nextftc.robot.opmode.BoundNextOpMode").getConstructors();
        for (Constructor<?> c : all) {
            if (c.getParameterTypes().length == 1) return (OpMode) c.newInstance(maker);
        }
        for (Constructor<?> c : all) {
            Class<?>[] types = c.getParameterTypes();
            int n = types.length;
            if (n < 3 || !types[n - 1].getName().equals("kotlin.jvm.internal.DefaultConstructorMarker")) continue;
            Object[] args = new Object[n];
            args[0] = maker;
            for (int i = 1; i < n - 2; i++) args[i] = zero(types[i]);
            args[n - 2] = ~1; // a bit per parameter: everything but the first takes its default
            return (OpMode) c.newInstance(args);
        }
        throw new IllegalStateException("this version of NextFTC is not supported");
    }

    private static Object zero(Class<?> type) {
        return type.isPrimitive() ? java.lang.reflect.Array.get(java.lang.reflect.Array.newInstance(type, 1), 0) : null;
    }

    /** Makes the NextFTC opmode each time the auto is initialized. */
    @SuppressWarnings("rawtypes")
    static final class Maker implements Function0 {
        final String auto;
        final boolean red;
        OpMode opMode;

        Maker(String auto, boolean red) {
            this.auto = auto;
            this.red = red;
        }

        @Override
        public Object invoke() {
            Object robot = RobotState.INSTANCE.getRobot();
            if (!(robot instanceof AutoRobot)) {
                throw new IllegalStateException("To run drawn autos, " + robot.getClass().getSimpleName() + " has to implement pathviz.AutoRobot");
            }
            return new Auto((AutoRobot) robot, auto, red, opMode);
        }
    }

    static final class Auto extends NextOpMode {
        private final AutoRobot robot;
        private final String auto;

        Auto(AutoRobot robot, String auto, boolean red, OpMode opMode) {
            super((NextRobot) robot, BulkReadHook.INSTANCE);
            this.robot = robot;
            this.auto = auto;
            robot.initAuto(auto, red, opMode);
            AutoBuilder.buildAuto(auto); // reports mistakes during init
        }

        @Override
        public void disabledPeriodic() {
            robot.initLoop();
        }

        @Override
        public void start() {
            AutoBuilder.buildAuto(auto).schedule();
        }
    }
}
