CLASSROOM PIPELINE KIT - EXACT RUN ORDER
========================================

WHERE TO PUT THIS FOLDER
------------------------
Put the whole folder here:

    D:\Capstone\Sixth-Sense-Detection\Classroom_Pipeline_Kit\

The normal file you edit is:

    settings.py

No repeated `export SIXTHSENSE_...` terminal variables are needed.


ONE-TIME LOCAL SERVER SETUP
---------------------------
1. Edit settings.py:
       SERVER_MODE = "local"
       ACCOUNT_NAME / ACCOUNT_EMAIL / ACCOUNT_PASSWORD
       BUILDING_NAME

2. Terminal A:
       cd /d/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit
       py 00_start_local_server.py

   This uses an ISOLATED database:
       Classroom_Pipeline_Kit/local_data/sixth-sense.sqlite

   It does not use/overwrite the repo's existing data/sixth-sense.sqlite.

3. Open the official Sixth Sense website:
       http://127.0.0.1:8080


CAPTURE CURRENT ISAAC ROOM + SENSOR GEOMETRY
--------------------------------------------
4. In Isaac Sim Script Editor run:
       00_capture_scene_geometry.py

   IMPORTANT: the file has:
       KIT_DIR = D:/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit

   It reads:
       NavMeshVolume     -> Classroom_A measurement
       NavMeshVolume_01  -> Classroom_B measurement
       NavMeshVolume_02  -> actual NavMesh (reported, never modified)

   It also records every sensor's WORLD position/orientation.
   It does NOT modify/save the USD.


CREATE ACCOUNT + BUILDING + ROOMS + CLUSTERS
--------------------------------------------
5. Terminal B:
       cd /d/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit
       py 01_setup_workspace.py

   On a fresh local server this creates:
       new account
       new building
       2 rooms
       6 clusters
       thermal/mmWave/Husky sensor configs

   It also writes:
       server_state.json

   Building origin convention:
       Isaac world (0,0,0) = building center

   Default requested coordinate mapping:
       server X = Isaac world Y
       server Y = Isaac world X

   Sensors are sent in WORLD meters, not room-relative coordinates.


EDIT ROOM / SENSOR OVERRIDES LATER
----------------------------------
6. Edit settings.py.

   Room overrides:
       ROOM_OVERRIDES

   Force cluster -> room:
       CLUSTER_ROOM_OVERRIDES

   Sensor world-position override:
       SENSOR_OVERRIDES

   Then either:
       py 02_edit_rooms.py

   for room-only changes, or:
       py 01_setup_workspace.py

   to reconcile building + rooms + clusters + sensors.


RAW SENSOR WEBSITE app_2.py
---------------------------
7. Terminal C:
       cd /d/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit
       py -m pip install fastapi uvicorn requests
       py app_2.py

   Open:
       http://127.0.0.1:8001/classroom

   This page is intentionally separate from the official Node dashboard and
   shows raw mmWave/Husky/thermal packets live.


EXPORTER OPTION A - RANDOM MOVEMENT ACROSS BOTH ROOMS
-----------------------------------------------------
8A. Restart Isaac once if old async exporters may still be running.
    Open Classroom.usda.
    Run in Script Editor:
       10_export_random_walk.py

    Default:
       Person_0 -> random in Classroom_A
       Person_1 -> random in Classroom_A
       Person_2 -> random in Classroom_B_Restricted


EXPORTER OPTION B - ALL THREE IN FIRST ROOM
--------------------------------------------
8B. Instead of 10_export_random_walk.py, run:
       11_export_everyone_first_room.py

    All 3 begin around Classroom_A center and continue random movement only
    inside Classroom_A.

Both exporters:
- create bright visible student-shaped proxies
- use a UNIQUE session-layer runtime root
- do not delete /World/Characters
- do not save people into Classroom.usda
- do not need Isaac timeline PLAY to advance
- write 10 Hz JSONL continuously
- rotate files every 60 seconds

Stop either with:
       classroom_exporter.stop()


STREAM TO THE SERVER + app_2
----------------------------
9. Terminal D:
       cd /d/Capstone/Sixth-Sense-Detection/Classroom_Pipeline_Kit
       py 20_stream_to_server.py

You should see:
       frame=00002
       frame=00004
       frame=00006
       ...

The same streamer sends to:
- the selected Sixth Sense Node server
- app_2.py when SEND_TO_APP2=True


VIEWING INFORMATION
-------------------
Official Sixth Sense website:
       http://127.0.0.1:8080

Use it for:
- login
- building
- rooms
- floor-plan editor
- cluster/sensor configuration

Raw live sensor diagnostics:
       http://127.0.0.1:8001/classroom

Use it for:
- packet counts
- online/offline
- mmWave targets/motion/range/speed
- Husky boxes
- thermal temperatures


USING ANOTHER PC AS THE SERVER
------------------------------
Edit settings.py on the Isaac/client PC:

       SERVER_MODE = "remote"
       REMOTE_SERVER_URL = "http://OTHER_PC_IP:8080"

If that remote server is completely fresh:
1. Copy Classroom_Pipeline_Kit into that PC's Sixth-Sense-Detection repo.
2. On the SERVER PC run:
       py 00_start_network_server.py
3. On the Isaac/client PC set SERVER_MODE="remote" and REMOTE_SERVER_URL.
4. Run 01_setup_workspace.py from the client kit.
5. /api/setup creates the first account/building remotely.

If that remote server is ALREADY initialized and your configured account does
not exist there, the current repo has no public create-additional-user/building
API. Copy these files to that server repo and run once there:
       settings.py
       common.py
       01B_create_account_building_direct_db.py
Then restart the remote server and rerun 01_setup_workspace.py from the client.

IMPORTANT: apply the backend fixes on the remote repo too:
       py 00_apply_backend_fixes.py

To let another PC connect to a server, start its backend with SSD_HOST=0.0.0.0
instead of 127.0.0.1. The supplied 00_start_local_server.py intentionally uses
127.0.0.1 because it is the safe local-only default.


RESETTING ONLY THE KIT'S LOCAL SERVER
-------------------------------------
Stop 00_start_local_server.py, then:
       py 00_reset_local_server_data.py
Type:
       RESET
Then start the local server again.

This does NOT delete the repo's original data directory.
