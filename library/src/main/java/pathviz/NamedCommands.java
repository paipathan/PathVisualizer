package pathviz;

import com.pedropathing.ivy.Command;

import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Supplier;

/**
 * The commands an auto can use by name. Register them before building an auto:
 *
 * <pre>NamedCommands.register("Intake", () -&gt; robot.set(Robot.State.INTAKE));</pre>
 *
 * The app finds these calls in the project's source and offers the names as building blocks, so
 * write the name as a plain string. A command used as a step has to finish on its own, or the
 * auto never gets to the next step.
 */
public final class NamedCommands {
    private static final Map<String, Supplier<Command>> COMMANDS = new TreeMap<>();

    private NamedCommands() {}

    /**
     * Registers a command. The supplier runs once for every place the auto uses the name, so each
     * gets a command of its own. Registering a name again replaces it.
     */
    public static void register(String name, Supplier<Command> command) {
        if (name == null || name.trim().isEmpty()) throw new IllegalArgumentException("A named command needs a name");
        if (command == null) throw new IllegalArgumentException("Named command \"" + name + "\" has no command");
        COMMANDS.put(name, command);
    }

    public static boolean has(String name) {
        return COMMANDS.containsKey(name);
    }

    public static Set<String> names() {
        return new TreeSet<>(COMMANDS.keySet());
    }

    public static void clear() {
        COMMANDS.clear();
    }

    static Command create(String name) {
        Command command = COMMANDS.get(name).get();
        if (command == null) throw new IllegalStateException("Named command \"" + name + "\" returned null");
        return command;
    }
}
