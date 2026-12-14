"""Agente local CLPTest: Supabase -> python-snap7 -> Siemens S7/PLCSIM.

Execute somente em uma máquina que tenha acesso ao CLP/PLCSIM.
A chave SUPABASE_KEY fica apenas neste computador e nunca no frontend.
"""
import os
import time
from datetime import datetime, timezone

import snap7
from dotenv import load_dotenv
from supabase import create_client

load_dotenv()

SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_KEY"]
DEVICE_CODE = os.getenv("DEVICE_CODE", "clptest")
PLC_HOST = os.getenv("PLC_HOST", "127.0.0.1")
PLC_RACK = int(os.getenv("PLC_RACK", "0"))
PLC_SLOT = int(os.getenv("PLC_SLOT", "2"))
POLL_INTERVAL = float(os.getenv("POLL_INTERVAL", "1.0"))
HEARTBEAT_INTERVAL = float(os.getenv("HEARTBEAT_INTERVAL", "10.0"))

COLOR_TO_BIT = {"VERMELHO": 0, "LARANJA": 1, "AMARELO": 2, "VERDE": 3, "AZUL": 4}

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
plc = snap7.client.Client()
memorias = [False] * 5
device_id = None


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def get_device_id():
    response = supabase.table("devices").select("id").eq("code", DEVICE_CODE).single().execute()
    return response.data["id"]


def set_presence(online: bool):
    if not device_id:
        return
    supabase.table("devices").update({"online": online, "last_seen_at": now_iso()}).eq("id", device_id).execute()
    supabase.table("plc_state").upsert({
        "device_id": device_id,
        "m0_0": memorias[0], "m0_1": memorias[1], "m0_2": memorias[2], "m0_3": memorias[3], "m0_4": memorias[4],
        "plc_connected": online,
        "updated_at": now_iso(),
    }).execute()


def connect_plc():
    if not plc.get_connected():
        print(f"Conectando ao CLP {PLC_HOST}, rack={PLC_RACK}, slot={PLC_SLOT}...")
        plc.connect(PLC_HOST, PLC_RACK, PLC_SLOT)
        print("CLP conectado.")


def write_memories():
    if not plc.get_connected():
        raise RuntimeError("CLP desconectado")
    data = plc.mb_read(0, 1)
    for bit, state in enumerate(memorias):
        if state:
            data[0] |= 1 << bit
        else:
            data[0] &= ~(1 << bit)
    plc.mb_write(0, 1, data)
    print(f"%MB0 atualizado: {[int(value) for value in memorias]}")


def read_memories():
    if not plc.get_connected():
        raise RuntimeError("CLP desconectado")
    data = plc.mb_read(0, 1)
    return [bool(data[0] & (1 << bit)) for bit in range(5)]


def process_command(command):
    global memorias
    if command["command_type"] == "RESET_ALL":
        memorias = [False] * 5
    elif command["command_type"] == "SET_COLOR":
        bit = command.get("bit_index")
        if bit is None:
            bit = COLOR_TO_BIT[command["color"]]
        if not 0 <= int(bit) <= 4:
            raise ValueError("bit_index inválido")
        memorias[int(bit)] = True
    else:
        raise ValueError(f"Comando não suportado: {command['command_type']}")
    write_memories()


def get_next_command():
    response = (
        supabase.table("commands")
        .select("id,command_type,color,bit_index")
        .eq("device_id", device_id)
        .eq("status", "PENDING")
        .order("created_at", desc=False)
        .limit(1)
        .execute()
    )
    return response.data[0] if response.data else None


def update_command(command_id, status, error_message=None):
    payload = {"status": status, "processed_at": now_iso() if status in ("EXECUTED", "FAILED") else None}
    if error_message:
        payload["error_message"] = error_message[:500]
    supabase.table("commands").update(payload).eq("id", command_id).execute()


def main():
    global device_id, memorias
    device_id = get_device_id()
    print(f"Agente iniciado para DEVICE_CODE={DEVICE_CODE}")
    last_heartbeat = 0.0
    try:
        while True:
            try:
                connect_plc()
                real_memorias = read_memories()
                state_changed = real_memorias != memorias
                memorias = real_memorias
                now = time.monotonic()
                if state_changed:
                    print(f"Mudança detectada no CLP: {[int(value) for value in memorias]}")
                if state_changed or now - last_heartbeat >= HEARTBEAT_INTERVAL:
                    set_presence(True)
                    last_heartbeat = now
                command = get_next_command()
                if command:
                    update_command(command["id"], "PROCESSING")
                    try:
                        process_command(command)
                        memorias = read_memories()
                        set_presence(True)
                        last_heartbeat = time.monotonic()
                        update_command(command["id"], "EXECUTED")
                    except Exception as error:
                        update_command(command["id"], "FAILED", str(error))
                        print(f"Falha no comando {command['id']}: {error}")
                time.sleep(POLL_INTERVAL)
            except Exception as error:
                print(f"Agente aguardando reconexão: {error}")
                try:
                    set_presence(False)
                except Exception:
                    pass
                if plc.get_connected():
                    plc.disconnect()
                time.sleep(3)
    except KeyboardInterrupt:
        print("Encerrando agente...")
    finally:
        try:
            memorias = [False] * 5
            if plc.get_connected():
                write_memories()
                plc.disconnect()
            set_presence(False)
        except Exception as error:
            print(f"Não foi possível zerar/desconectar o CLP: {error}")


if __name__ == "__main__":
    main()
