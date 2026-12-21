# Guía: VM de desarrollo en VirtualBox y despliegue de prueba

> Estado: **guía, no ejecutada todavía.** Usa el inventario `development` y el stack `core` tal
> como existen en el repo. Los resultados se anotan en la [sección 12](#12-registrar-resultados).

## 0. Objetivo y alcance

Probar en una VM descartable, antes de tocar el servidor real, lo que hasta ahora solo se validó
de forma estática o en Docker Desktop:

| Se prueba en la VM | No se puede probar en la VM |
|---|---|
| Ubuntu Server 26.04 + roles `common`, `users`, `ssh`, `firewall`, `docker`, `monitoring` con systemd real | GPU / driver NVIDIA (VirtualBox no hace passthrough en Windows) |
| Disponibilidad de los repos apt (Docker) para 26.04 | Discos de datos reales, `storage` con cambios, centinelas |
| Idempotencia (`changed=0` en la segunda corrida) | Rendimiento de modelos (benchmark de la Fase 3) |
| `deploy.yml` (política de Compose, `.env` desde Vault, redes) | Caddy con certificado `ts.net` (el rol `caddy` todavía no existe) |
| Build de `jarvis/api` en Linux y stack `core` con `/srv/appdata` real | Tailscale (opcional; requiere auth key) |
| Login, chat SSE con Ollama en CPU, estado del servidor, reinicio de la VM | |

```mermaid
flowchart LR
  subgraph Windows
    WSL[WSL2 Ubuntu<br/>control node Ansible]
    BR[Navegador / curl]
  end
  subgraph VM[VM jarvis-dev · Ubuntu 26.04]
    SSH[sshd :22]
    API[jarvis-api<br/>127.0.0.1:3000]
    PG[(postgres)]
    OL[ollama CPU<br/>solo dev]
  end
  WSL -- SSH 192.168.56.10 --> SSH
  BR -- túnel SSH localhost:3000 --> SSH --> API
  API --> PG
  API --> OL
```

La API se publica solo en `127.0.0.1` de la VM (igual que en producción). Desde Windows se llega
con un **túnel SSH**; no se abre ningún puerto extra.

## 1. Requisitos (verificado en esta máquina el 2026-12-21)

| Requisito | Estado |
|---|---|
| VirtualBox | ✅ 7.2.24 |
| Adaptador host-only `192.168.56.1/24` | ✅ existe (coincide con `firewall_lan_subnet` del inventario `development`) |
| RAM / CPU del host | ✅ 32 GB / 16 hilos |
| WSL2 con Ubuntu (control node) | ❌ solo está `docker-desktop`: instalar en el paso 5 |
| ISO de Ubuntu Server 26.04 LTS (amd64) | ⏳ descargar de ubuntu.com y verificar su SHA-256 |

**VirtualBox y Hyper-V:** con WSL2/Docker Desktop activos, Windows usa su hipervisor y
VirtualBox corre encima de él (Windows Hypervisor Platform). Funciona, pero más lento (ícono de
tortuga en la VM). Es esperable; no desactives Hyper-V porque WSL2 lo necesita.

Verificar la ISO (PowerShell), comparando con el `SHA256SUMS` publicado junto a ella:

```powershell
Get-FileHash .\ubuntu-26.04*-live-server-amd64.iso -Algorithm SHA256
```

## 2. Crear la VM

Con `VBoxManage` (reproducible; sintaxis de VirtualBox 7.2). Ajustá `$ISO`:

```powershell
$VB  = "$env:ProgramFiles\Oracle\VirtualBox\VBoxManage.exe"
$VM  = 'jarvis-dev'
$ISO = "$env:USERPROFILE\Downloads\ubuntu-26.04-live-server-amd64.iso"
$DIR = "$env:USERPROFILE\VirtualBox VMs\$VM"

& $VB createvm --name $VM --ostype Ubuntu_64 --register
& $VB modifyvm $VM --cpus=4 --memory=8192 --vram=16 --firmware=efi --graphicscontroller=vmsvga `
  --audio-enabled=off --boot1=dvd --boot2=disk `
  --nic1=nat --nic2=hostonly --host-only-adapter2="VirtualBox Host-Only Ethernet Adapter"
& $VB createmedium disk --filename "$DIR\$VM.vdi" --size 40960 --format VDI
& $VB storagectl $VM --name SATA --add sata --controller IntelAhci
& $VB storageattach $VM --storagectl SATA --port 0 --device 0 --type hdd --medium "$DIR\$VM.vdi"
& $VB storageattach $VM --storagectl SATA --port 1 --device 0 --type dvddrive --medium $ISO
& $VB startvm $VM
```

| Recurso | Valor | Motivo |
|---|---|---|
| CPU / RAM | 4 / 8 GB | Postgres + API + Ollama en CPU con un modelo de 0,5B |
| Disco | 40 GB dinámico | SO + imágenes (`jarvis/api` ≈ 0,4 GB, `api-migrate` ≈ 1 GB, Ollama, Postgres) |
| NIC 1 | NAT | Salida a Internet (apt, imágenes Docker) |
| NIC 2 | Host-only | IP fija `192.168.56.10` para SSH desde Windows/WSL |

## 3. Instalar Ubuntu Server 26.04

En el instalador:

1. Idioma y teclado a gusto.
2. Red: dejar ambas interfaces por DHCP (la fija se configura en el paso 4).
3. Disco: **usar todo el disco** (con LVM por defecto). Es una VM descartable; en el servidor real
   el particionado es manual según [deployment-plan.md](../deployment-plan.md).
4. Perfil: nombre del servidor `jarvis-dev`, usuario **`jarvis`** (es `jarvis_admin_user` del
   inventario), contraseña fuerte (se usa para `sudo`; va al Vault en el paso 6).
5. **Instalar OpenSSH server: sí.** No importar claves. Ningún snap adicional.
6. Al terminar, reiniciar y quitar la ISO:
   `& $VB storageattach $VM --storagectl SATA --port 1 --device 0 --medium emptydrive`.

## 4. IP fija en la red host-only

En la consola de la VM:

```bash
ip -br link        # identificar la 2.ª interfaz (suele ser enp0s8)
sudo tee /etc/netplan/60-hostonly.yaml >/dev/null <<'EOF'
network:
  version: 2
  ethernets:
    enp0s8:
      dhcp4: false
      addresses: [192.168.56.10/24]
EOF
sudo chmod 600 /etc/netplan/60-hostonly.yaml
sudo netplan apply
ip -br addr show enp0s8   # 192.168.56.10/24
```

Desde Windows: `ping 192.168.56.10`.

**Snapshot de la VM limpia** (para repetir todo desde cero cuando quieras):

```powershell
& $VB snapshot jarvis-dev take "01-ubuntu-limpio" --description "Ubuntu 26.04 recién instalado + IP fija"
```

## 5. Control node: WSL2 Ubuntu

```powershell
wsl --install -d Ubuntu-24.04
```

Dentro de WSL:

```bash
sudo apt update && sudo apt install -y python3-venv python3-pip git openssh-client make whois openssl

# Clonar DENTRO de WSL (no trabajar en /mnt/c: ahí Ansible ignora ansible.cfg).
# Se clona desde la copia de Windows: solo trae lo commiteado.
git clone /mnt/c/Users/migue/Documents/proyectos/PERSONALES/jarvis-homelab ~/jarvis-homelab
cd ~/jarvis-homelab/infra/ansible

python3 -m venv ~/.venvs/jarvis-ansible
source ~/.venvs/jarvis-ansible/bin/activate
pip install -r requirements.txt
ansible-galaxy collection install -r requirements.yml

# Clave SSH y acceso a la VM
ssh-keygen -t ed25519 -C "miguel@wsl"
chmod 700 ~/.ssh && chmod 600 ~/.ssh/id_ed25519
ssh-copy-id jarvis@192.168.56.10      # acepta la huella del host (host_key_checking está activo)
ssh jarvis@192.168.56.10 true         # debe entrar sin pedir contraseña
```

Para traer cambios nuevos del repo de Windows más adelante: `cd ~/jarvis-homelab && git pull`.

## 6. Configurar el inventario `development`

```bash
cd ~/jarvis-homelab/infra/ansible
cp inventories/development/hosts.example.yml inventories/development/hosts.yml   # ya apunta a 192.168.56.10
```

En `inventories/development/group_vars/all/main.yml`:

```yaml
users_admin_authorized_keys:
  - "ssh-ed25519 AAAA... miguel@wsl"     # contenido de ~/.ssh/id_ed25519.pub (no es secreto)

deploy_stacks: [core]
```

Secretos en Ansible Vault (nunca en git; `vault.yml` está en `.gitignore`):

```bash
mkdir -p ~/.config/jarvis && chmod 700 ~/.config/jarvis
openssl rand -base64 32 > ~/.config/jarvis/vault_pass && chmod 600 ~/.config/jarvis/vault_pass
echo 'export ANSIBLE_VAULT_PASSWORD_FILE=~/.config/jarvis/vault_pass' >> ~/.bashrc
export ANSIBLE_VAULT_PASSWORD_FILE=~/.config/jarvis/vault_pass

# Generar los secretos del stack (copiar las salidas al vault)
openssl rand -hex 24      # POSTGRES_PASSWORD
openssl rand -base64 48   # SESSION_SECRET

ansible-vault create inventories/development/group_vars/all/vault.yml
```

Contenido del vault (claves de `vault.example.yml`):

```yaml
ansible_become_password: "<contraseña de sudo del usuario jarvis>"
vault_users_admin_password_hash: ""
vault_tailscale_authkey: ""
vault_deploy_stack_env:
  core:
    POSTGRES_PASSWORD: "<generado>"
    SESSION_SECRET: "<generado>"
    JARVIS_API_TAG: "0.1.0"
    # Solo en la VM: modelo chico para Ollama en CPU (paso 10).
    OLLAMA_DEFAULT_MODEL: "qwen2.5:0.5b"
```

Si perdés `vault_pass`, el vault no se puede abrir: guardalo también en tu gestor de contraseñas.

## 7. Aplicar los playbooks

Regla: **`--check --diff` primero, revisar, aplicar, y repetir el check** (debe dar `changed=0`).
Todo desde `~/jarvis-homelab/infra/ansible` con el venv activo. El inventario por defecto ya es
`development`.

```bash
make lint && make syntax

ansible-playbook playbooks/preflight.yml                 # solo lectura

ansible-playbook playbooks/base.yml --check --diff
ansible-playbook playbooks/base.yml
ansible-playbook playbooks/base.yml --check --diff       # esperado: changed=0

ssh jarvis@192.168.56.10 true                            # SSH sigue funcionando tras el hardening

ansible-playbook playbooks/storage.yml --check --diff    # sin discos: solo informa
ansible-playbook playbooks/storage.yml

ansible-playbook playbooks/docker.yml --check --diff
ansible-playbook playbooks/docker.yml
ansible-playbook playbooks/docker.yml --check --diff     # esperado: changed=0

ansible-playbook playbooks/deploy.yml --check --diff
ansible-playbook playbooks/deploy.yml
```

Se omiten `nvidia.yml` (`nvidia_enabled: false`) y `remote-access.yml` (`tailscale_enabled: false`).

Verificación en la VM:

```bash
ssh jarvis@192.168.56.10
sudo ufw status verbose                       # deny incoming; 22/tcp desde 192.168.56.0/24
sudo sshd -T | grep -Ei 'passwordauth|permitroot|allowusers'
docker --version; docker compose version
sudo ls -la /opt/jarvis/compose/core/         # compose.yaml (0640) y .env (0600, root)
ls -ld /srv/appdata/postgres
sudo docker network ls | grep jarvis          # jarvis-ai, jarvis-notify (internal)
```

**Si el repo apt de Docker no tiene 26.04 todavía:** ver
[recovery.md › Repositorio apt no disponible](../../infra/ansible/docs/recovery.md#repositorio-apt-no-disponible).
Anotarlo: es justamente uno de los supuestos a verificar.

Snapshot: `& $VB snapshot jarvis-dev take "02-ansible-base-docker"`.

## 8. Construir las imágenes en la VM

Las imágenes se construyen **en el servidor**, desde lo commiteado (`git archive` no incluye
`.env`, `node_modules` ni archivos ignorados). Desde WSL:

```bash
cd ~/jarvis-homelab
ssh jarvis@192.168.56.10 'rm -rf ~/src/jarvis-homelab && mkdir -p ~/src/jarvis-homelab'
git archive --format=tar HEAD | ssh jarvis@192.168.56.10 'tar -x -C ~/src/jarvis-homelab'

ssh -t jarvis@192.168.56.10 '
  cd ~/src/jarvis-homelab &&
  sudo docker build -f apps/api/Dockerfile --target runtime --build-arg VERSION=0.1.0 -t jarvis/api:0.1.0 . &&
  sudo docker build -f apps/api/Dockerfile --target migrate -t jarvis/api-migrate:0.1.0 . &&
  sudo docker image ls "jarvis/*"'
```

El tag (`0.1.0`) tiene que coincidir con `JARVIS_API_TAG` del vault.

## 9. Levantar el stack `core`

En la VM (`ssh jarvis@192.168.56.10`):

```bash
S=/opt/jarvis/compose/core
DC="sudo docker compose --project-directory $S"

$DC --profile db up -d --wait
$DC --profile migrate run --rm migrate        # "All migrations have been successfully applied."
$DC --profile migrate run --rm migrate        # idempotente: "No pending migrations to apply."
$DC --profile app up -d --wait
$DC ps                                        # postgres y api: healthy

# Primer admin (la contraseña se tipea sin eco y se pasa por stdin)
read -rsp 'Password: ' P && echo && printf '%s' "$P" | $DC exec -T api node dist/cli/create-admin.js --username miguel; unset P

curl -s http://127.0.0.1:3000/api/health
curl -s http://127.0.0.1:3000/api/health/ready
```

Opcional, panel (contenedores vía proxy de solo lectura): `$DC --profile app --profile panel up -d --wait`.

## 10. Ollama en CPU (solo en la VM)

El stack `ai` reserva GPU y usa `/srv/fast/ollama` (no existe sin discos), así que en la VM se
levanta un Ollama aparte, **solo para desarrollo**. La red `jarvis-ai` es interna (sin Internet):
primero se descarga el modelo y después se conecta.

```bash
sudo docker run -d --name ollama-dev --restart unless-stopped \
  --security-opt no-new-privileges:true -v ollama-dev:/root/.ollama ollama/ollama:0.40.24
sudo docker exec ollama-dev ollama pull qwen2.5:0.5b
sudo docker network connect --alias ollama jarvis-ai ollama-dev
sudo docker network disconnect bridge ollama-dev   # sin salida a Internet de acá en adelante
```

La API ya usa `http://ollama:11434` y `OLLAMA_DEFAULT_MODEL=qwen2.5:0.5b` (del vault).

## 11. Probar desde Windows

Túnel SSH (deja abierta esta terminal; PowerShell o WSL):

```bash
ssh -N -L 3000:127.0.0.1:3000 jarvis@192.168.56.10
```

En otra terminal de **WSL** (el JSON con comillas es más simple en bash):

```bash
B=http://127.0.0.1:3000/api
curl -s $B/health; echo
read -rsp 'Password: ' P; echo
curl -s -c /tmp/jar -H 'Content-Type: application/json' -H 'X-Jarvis-CSRF: 1' \
  -d "{\"username\":\"miguel\",\"password\":\"$P\"}" $B/v1/auth/login; unset P; echo
# curl no reenvía cookies Secure por http: se pasa a mano
TOKEN=$(awk '/jarvis_session/ {print $7}' /tmp/jar)
H=(-H "Cookie: jarvis_session=$TOKEN" -H 'X-Jarvis-CSRF: 1' -H 'Content-Type: application/json')

curl -s "${H[@]}" $B/v1/auth/me; echo
CONV=$(curl -s "${H[@]}" -d '{}' $B/v1/conversations | sed -E 's/.*"id":"([^"]+)".*/\1/')
curl -N -s "${H[@]}" -d '{"content":"Decime hola en una palabra"}' $B/v1/conversations/$CONV/messages
curl -s "${H[@]}" $B/v1/system/status | python3 -m json.tool
curl -s "${H[@]}" "$B/v1/audit?limit=5" | python3 -m json.tool
rm -f /tmp/jar
```

En el navegador, `http://localhost:3000/api/health` también funciona por el túnel (la UI llega
con `apps/web`).

**Reinicio:** `ssh jarvis@192.168.56.10 sudo reboot`, esperar y verificar que `postgres`, `api`
(y `ollama-dev`) vuelvan solos (`restart: unless-stopped`) y que los datos sigan ahí.

## 12. Registrar resultados

Completar y pasar a [infra/ansible/docs/procedures/site.md](../../infra/ansible/docs/procedures/site.md)
(sección "No ejecutado") y a [infra/compose/README.md](../../infra/compose/README.md):

| Verificación | Resultado | Notas |
|---|---|---|
| `preflight.yml` en VM real: `changed=0` | | |
| `base.yml` aplica sin errores; 2.ª corrida `changed=0` | | |
| SSH sigue entrando tras el hardening; contraseña rechazada | | |
| UFW: deny incoming, 22/tcp solo desde `192.168.56.0/24` | | |
| Repo apt de Docker disponible para 26.04 | | |
| `docker.yml`: 2.ª corrida `changed=0`; `daemon.json` con bind `127.0.0.1` | | |
| `deploy.yml`: política OK, `.env` 0600 root, redes internas creadas | | |
| Build de `jarvis/api` y `jarvis/api-migrate` en la VM | | tiempo de build |
| `migrate` aplica e idempotente | | |
| `api` healthy con `/srv/appdata/postgres` real | | |
| Login, chat SSE con Ollama CPU, estado del servidor | | |
| Reinicio de la VM: servicios vuelven solos, datos intactos | | |
| RAM usada (`docker stats --no-stream`, `free -h`) | | |

## 13. Volver atrás o limpiar

```powershell
& $VB controlvm jarvis-dev poweroff
& $VB snapshot jarvis-dev restore "02-ansible-base-docker"   # o "01-ubuntu-limpio"
& $VB startvm jarvis-dev --type headless
# Borrar la VM por completo:
& $VB unregistervm jarvis-dev --delete
```

## 14. Problemas conocidos

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| Ansible ignora `ansible.cfg` | Repo en `/mnt/c` (world-writable) | Trabajar en `~/jarvis-homelab` dentro de WSL |
| `Host key verification failed` | Primera conexión o VM reinstalada / snapshot restaurado | `ssh-keygen -R 192.168.56.10` y volver a conectar una vez |
| `Missing sudo password` | Falta `ansible_become_password` en el vault | Agregarla o usar `-K` |
| SSH no entra tras `base.yml` | Clave no cargada en `users_admin_authorized_keys` | Consola de la VM; ver [recovery.md](../../infra/ansible/docs/recovery.md) |
| VM muy lenta | VirtualBox sobre Hyper-V | Esperable; bajar a 2 vCPU si el host sufre |
| `api` reinicia en bucle | Variable faltante o inválida | `sudo docker logs jarvis-core-api-1`: el error nombra la variable (sin su valor) |
| Chat: `unavailable` / `model_not_found` | `ollama-dev` no está en `jarvis-ai` o falta el modelo | Paso 10 |
