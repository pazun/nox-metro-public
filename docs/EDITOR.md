# Editor guide

The editor is at `/admin`. It needs an account.

## Create an account

```bash
npm run admin:create
```

The command asks for a user name and password. Nothing is written to a file in the repository. For servers without a terminal, set `NOX_ADMIN_USER` and `NOX_ADMIN_PASSWORD` for the first start only.

## Make a new city

1. Choose **New network**, enter the city, country code, address and approximate coordinates, and create it.
2. In **Lines**, type a code such as `M1`, pick a colour and press **Add**.
3. Choose **Add station** (S) and click on the diagram. Type the name on the right.
4. Choose **Connect** (C) and click the stations in riding order. Both directions are created. Clicking from a middle station starts a branch.
5. Set the real positions: open **Side by side** and drag stations on the street map, or type coordinates.
6. Select a piece of track to enter minutes and a source. Without them the time stays an estimate.
7. Check **Checks**, try a route in **Passenger preview**, then press **Publish**.

Drafts save themselves. Visitors see nothing until you publish.

## Shape the diagram

- Drag a station to move it; it snaps to the grid and to the lines of its neighbours. Hold Alt to move freely.
- Shift and drag selects several stations. Arrow keys nudge them.
- Select a piece of track for bends: automatic, straight, or your own square handles. Alt and click removes a handle.
- Drag a name to pin it.
- **Network, Arrange automatically** draws the diagram again. You can keep what you placed by hand.
- Undo and redo: Cmd or Ctrl with Z, and with Shift.

## Import

**CSV**: one row per stop in riding order. `samples/network.csv` is a working example. Columns are recognised by name and can be mapped by hand.

| Column | |
| --- | --- |
| `line`, `station`, `lat`, `lon` | Required |
| `name_en`, `line_name`, `color`, `mode`, `station_id` | Optional descriptions |
| `order` | Sort key, if rows are not in riding order |
| `service` | Name of a branch or stopping pattern |
| `minutes` | Time to the next stop |
| `oneway` | `yes` for one direction only |
| `wheelchair` | `yes`, `limited` or `no` |

**GTFS**: choose the zip file, then the routes. Stops are merged into stations, and times come from the timetable. The file is read in your browser and not uploaded.

**JSON**: a file exported here, including drafts from another installation.

Each import shows a preview and lists problems before anything is created.

To bring a file into a network that exists already, use its address in **New network** and choose **Compare with the existing network**, or open the network and choose a JSON file under **Network, Export**. A review shows added, removed and changed lines, stations, services and times, and the problems the result would have. Stations with the same name within 600 m, and lines with the same code, are treated as the same. Nothing changes until you press **Apply to the draft**, and Undo takes it back.

## Dataset updates

Networks nobody has edited follow the dataset. A network published from the editor keeps its own version. When a newer dataset arrives, the editor says so at the top and **Review the update** compares the two:

- Changes from the dataset are taken where you changed nothing.
- Where both sides changed the same thing, yours is kept and listed.
- The current diagram stays, with symbols placed by hand. New stations get a place beside their neighbours.

## Data quality

**Data quality** in the header lists every live network with its problems, evidence, lines without a second source and the age of its oldest source. It can be filtered by kind of problem.

When you change where a line runs, its evidence level is withdrawn until the pipeline compares it again.

## Publish, compare, restore

**Publish** lists the differences from the live version. Networks with errors cannot be published. Warnings point at likely mistakes: a station entered twice, a branch without its return service, a station far off its line, neighbours more than 60 km apart, or stations that cannot be reached. **History** shows how an earlier version differs from your draft and can restore it as a new draft. To roll back, restore and publish. Published versions are kept. Dataset versions are removed when nothing refers to them, except the latest three.

## Export

**Network** offers JSON (network, geometry and layout), SVG and PNG. The SVG contains its font. Keep the attribution when you share exports: see [data/LICENSE.md](../data/LICENSE.md).
