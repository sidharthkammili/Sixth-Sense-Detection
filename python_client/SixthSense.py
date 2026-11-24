from argparse import ArgumentError

import requests
from dataclasses import dataclass, asdict
import json

BACKEND_URL = "http://localhost:8080"

@dataclass
class RoomConfig:
    building_id: str
    name: str
    x: float
    y: float
    width: float
    length: float
    height: float
    capacity: int
    restricted: bool

@dataclass
class SensorConfig:
    type: str
    x: float
    y: float
    z: float
    pitch: float
    rotation: float

@dataclass
class ClusterConfig:
    cluster_identifier: str
    room_id: str
    sensors: list[SensorConfig]

def login(email, password):
    session = requests.Session()

    login_payload = {
        "email": email,
        "password": password,
    }

    response = session.post(BACKEND_URL + "/api/login", json=login_payload)
    if response.status_code != 200:
        print(f"{response.status_code}: {response.reason}")
        raise Exception("Login failed")

    session.headers.update({"X-Csrf-Token": response.json()["csrf"]})

    return session

def create_room(session: requests.Session, config: RoomConfig):
    if not isinstance(config, RoomConfig):
        raise TypeError("RoomConfig must be of type RoomConfig")

    payload = asdict(config)
    print(f"Creating room with payload: {payload}")

    response = session.post(f"{BACKEND_URL}/api/rooms", json=payload)
    return response.status_code, response.json()

def create_cluster(session: requests.Session, config: ClusterConfig):
    if not isinstance(config, ClusterConfig):
        raise TypeError("ClusterConfig must be of type ClusterConfig")

    payload = asdict(config)

    response = session.post(f"{BACKEND_URL}/api/clusters", json=payload)
    return response.status_code, response.json()

