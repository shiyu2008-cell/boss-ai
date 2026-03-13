import { useRef, useMemo, useState, useEffect, useCallback } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Group, Vector3 } from 'three';
import { Enemy, useGameStore } from '../../../store/gameStore';
import { playSound } from '../../../utils/audio';
import { Billboard } from '@react-three/drei';

const CONFIG = {
  SIZE: { length: 70, width: 50, height: 18, frontHeight: 2 },
  POSITION: { y: 20, z: -60, combatZ: -35 },
  PHASE: { P2: 0.7, P3: 0.3 },
  ATTACK: {
    mainCannonCD: 2.5,
    broadsideCD: 1.8,
    hangarCD: 4.0,
    missileCD: 3.0,
    laserCharge: 6.0,
    duration: {
      main_cannon: 1.5,
      broadside: 1.0,
      hangar_spawn: 2.0,
      missile_barrage: 1.8,
      tracking_shot: 1.2,
      doomsday: 8.0
    }
  }
};

const COLORS = {
  hull: 0xC8D0D8,
  hullDark: 0x3A4048,
  engineRed: 0xFF1A1A,
  mainWeapon: 0xFF0000,
  hangarOrange: 0xFF4400,
  bridgeCyan: 0x00FFFF,
  panel: 0x2A3038
};

type AttackPattern = 'main_cannon' | 'broadside' | 'hangar_spawn' | 'missile_barrage' | 'tracking_shot' | 'doomsday' | 'idle';

export function Boss_StarDestroyer_Eternal({ enemy }: { enemy: Enemy }) {
  if (!enemy) return null;
  
  const { camera } = useThree();
  const groupRef = useRef<Group>(null);
  const mainCannonRef = useRef<Group>(null);
  
  const { gameState, isPaused, spawnEnemy, enemyKilled } = useGameStore();
  
  const [phase, setPhase] = useState(1);
  const [isCharging, setIsCharging] = useState(false);
  const [chargeProgress, setChargeProgress] = useState(0);
  const [isInvulnerable, setIsInvulnerable] = useState(false);
  const [currentAttack, setCurrentAttack] = useState<AttackPattern>('idle');
  const [isDead, setIsDead] = useState(false);
  
  const phaseLock = useRef(false);
  const chargeStartTime = useRef(0);
  const lastAttackTime = useRef<Record<string, number>>({});
  const timersRef = useRef<number[]>([]);
  const attackStartTime = useRef<number>(0);
  const deathAnimRef = useRef({ startTime: 0, particles: [] as any[] });

  const materials = useMemo(() => ({
    hull: new THREE.MeshStandardMaterial({ 
      color: COLORS.hull, roughness: 0.4, metalness: 0.7, flatShading: true 
    }),
    dark: new THREE.MeshStandardMaterial({ 
      color: COLORS.hullDark, roughness: 0.8, flatShading: true 
    }),
    engine: new THREE.MeshStandardMaterial({ 
      color: COLORS.engineRed, emissive: COLORS.engineRed, emissiveIntensity: 4 
    }),
    mainWeapon: new THREE.MeshStandardMaterial({ 
      color: COLORS.mainWeapon, emissive: COLORS.mainWeapon, emissiveIntensity: 0 
    }),
    weaponHot: new THREE.MeshStandardMaterial({ 
      color: 0xFFAA00, emissive: 0xFFAA00, emissiveIntensity: 5 
    }),
    hangar: new THREE.MeshBasicMaterial({ 
      color: COLORS.hangarOrange, transparent: true, opacity: 0.9 
    }),
    bridge: new THREE.MeshStandardMaterial({ 
      color: COLORS.bridgeCyan, emissive: COLORS.bridgeCyan, emissiveIntensity: 2, flatShading: true
    }),
    panel: new THREE.MeshBasicMaterial({ color: COLORS.panel, transparent: true, opacity: 0.3 })
  }), []);

  // 双楔形舰体几何（正视图倒三角+侧视图楔形+顶视图三角）
  const hullGeometry = useMemo(() => {
    const { length, width, height, frontHeight } = CONFIG.SIZE;
    const halfW = width / 2;
    const halfL = length / 2;
    
    // 6顶点定义封闭楔形
    const vertices = new Float32Array([
      // 上表面（前尖后宽）
      0, frontHeight, halfL,           // 0 前上 (舰首)
      -halfW, height, -halfL,          // 1 后左上
      halfW, height, -halfL,           // 2 后右上
      
      // 下表面
      0, 0, halfL,                     // 3 前下
      halfW, 0, -halfL,                // 5 后右下（顺序为顺时针）
      -halfW, 0, -halfL,               // 4 后左下
      
      // 左侧面（梯形）
      0, frontHeight, halfL, 0, -halfW, 0, -halfL, -halfW, height, -halfL,
      0, frontHeight, halfL, 0, 0, halfL, -halfW, 0, -halfL,
      
      // 右侧面
      0, frontHeight, halfL, halfW, height, -halfL, halfW, 0, -halfL,
      0, frontHeight, halfL, halfW, 0, -halfL, 0, 0, halfL,
      
      // 后侧面（垂直矩形）
      -halfW, height, -halfL, -halfW, 0, -halfL, halfW, 0, -halfL,
      -halfW, height, -halfL, halfW, 0, -halfL, halfW, height, -halfL
    ]);
    
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geo.computeVertexNormals();
    
    return { mesh: geo, edges: new THREE.EdgesGeometry(geo) };
  }, []);

  const clearAllTimers = useCallback(() => {
    timersRef.current.forEach(id => clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => {
    if (groupRef.current && enemy.position) {
      groupRef.current.position.set(enemy.position[0], CONFIG.POSITION.y, CONFIG.POSITION.z);
    }
    return () => {
      clearAllTimers();
      Object.values(materials).forEach(m => m.dispose());
    };
  }, [enemy.id]);

  useEffect(() => {
    if (enemy.isDying && !isDead) {
      setIsDead(true);
      deathAnimRef.current.startTime = performance.now();
      playSound('critical_explosion');
      clearAllTimers();
      deathAnimRef.current.particles = Array.from({ length: 60 }, () => ({
        pos: new Vector3((Math.random() - 0.5) * 40, (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 60),
        vel: new Vector3((Math.random() - 0.5) * 20, Math.random() * 15, (Math.random() - 0.5) * 20),
        life: 1.0
      }));
    }
  }, [enemy.isDying, isDead, clearAllTimers]);

  useFrame((state, delta) => {
    if (!groupRef.current || gameState !== 'playing' || isPaused) return;
    const time = state.clock.elapsedTime;
    const group = groupRef.current;

    if (isDead) {
      const elapsed = (performance.now() - deathAnimRef.current.startTime) / 1000;
      if (elapsed > 3) { enemyKilled(enemy.id, enemy.type); return; }
      group.rotation.z += delta * 0.3;
      group.rotation.x += delta * 0.2;
      group.scale.setScalar(Math.max(0.1, 1 - elapsed * 0.3));
      materials.engine.emissiveIntensity = 5 + Math.sin(elapsed * 20) * 5;
      return;
    }

    if ((window as any).devModeEnabled && (window as any).enemiesFrozen) return;

    const hpRatio = enemy.health / enemy.maxHealth;
    if (!phaseLock.current) {
      if (hpRatio <= CONFIG.PHASE.P3 && phase === 2) {
        phaseLock.current = true;
        setPhase(3);
        setIsCharging(true);
        chargeStartTime.current = performance.now();
        playSound('doomsday_warning');
        timersRef.current.push(window.setTimeout(() => setIsInvulnerable(false), 3000));
      } else if (hpRatio <= CONFIG.PHASE.P2 && phase === 1) {
        phaseLock.current = true;
        setPhase(2);
        setIsInvulnerable(true);
        playSound('shield_up');
        spawnShieldOrbs();
        timersRef.current.push(window.setTimeout(() => {
          setIsInvulnerable(false);
          phaseLock.current = false;
        }, 4000));
      }
    }

    // 入场与悬浮
    if (group.position.z < CONFIG.POSITION.combatZ) {
      group.position.z += delta * 8;
      group.position.y = CONFIG.POSITION.y + Math.sin(time * 1.5) * 1;
    } else {
      group.position.y = CONFIG.POSITION.y + Math.sin(time * 0.3) * 0.5;
    }
    group.rotation.z = Math.sin(time * 0.15) * 0.03;

    // 炮塔瞄准
    if (mainCannonRef.current && camera) {
      const target = Math.atan2(camera.position.x - group.position.x, camera.position.z - group.position.z);
      mainCannonRef.current.rotation.y = THREE.MathUtils.lerp(mainCannonRef.current.rotation.y, target, delta * 1.2);
    }

    // 攻击逻辑
    if (!isCharging) executeAttacks(time);
    else updateDoomsdayCharge();

    // 攻击特效
    if (currentAttack !== 'idle' && attackStartTime.current > 0) {
      const attackTime = (performance.now() - attackStartTime.current) / 1000;
      const duration = CONFIG.ATTACK.duration[currentAttack];
      if (attackTime > duration) { setCurrentAttack('idle'); attackStartTime.current = 0; }
      else {
        const p = attackTime / duration;
        if (currentAttack === 'main_cannon') materials.mainWeapon.emissiveIntensity = 3 + Math.sin(p * Math.PI * 4) * 2;
        else if (currentAttack === 'broadside') materials.weaponHot.emissiveIntensity = p < 0.3 ? 5 : 0;
        else if (currentAttack === 'hangar_spawn') materials.hangar.opacity = 0.9 + Math.sin(p * Math.PI * 3) * 0.1;
      }
    }

    if (enemy.position) {
      enemy.position[0] = group.position.x;
      enemy.position[1] = group.position.y;
      enemy.position[2] = group.position.z;
    }
  });

  const executeAttacks = (time: number) => {
    const last = lastAttackTime.current;
    if (phase === 1) {
      if (time - (last.main || 0) > CONFIG.ATTACK.mainCannonCD) { fireMainCannon(); last.main = time; }
      if (time - (last.side || 0) > CONFIG.ATTACK.broadsideCD) { fireBroadside(); last.side = time; }
    } else if (phase === 2) {
      if (time - (last.main || 0) > CONFIG.ATTACK.mainCannonCD * 0.8) { fireMainCannon(); last.main = time; }
      if (time - (last.hangar || 0) > CONFIG.ATTACK.hangarCD) { fireHangarSpawn(); last.hangar = time; }
      if (time - (last.track || 0) > 2.5) { fireTrackingShot(); last.track = time; }
    } else if (phase === 3) {
      if (time - (last.main || 0) > 1.5) { fireMainCannon(); last.main = time; }
      if (time - (last.missile || 0) > CONFIG.ATTACK.missileCD) { fireMissileBarrage(); last.missile = time; }
      if (time - (last.side || 0) > 1.0) { fireBroadside(); last.side = time; }
    }
  };

  const fireMainCannon = () => {
    setCurrentAttack('main_cannon');
    attackStartTime.current = performance.now();
    playSound('heavy_laser');
    materials.mainWeapon.emissiveIntensity = 5;
    timersRef.current.push(window.setTimeout(() => materials.mainWeapon.emissiveIntensity = 0, 200));
    
    for (let i = 0; i < 3; i++) {
      timersRef.current.push(window.setTimeout(() => {
        if (!groupRef.current) return;
        const spawnPos = new Vector3(groupRef.current.position.x, groupRef.current.position.y - 2, groupRef.current.position.z - 35);
        spawnEnemy({
          id: `laser_${Date.now()}_${i}`,
          type: 'heavy_laser',
          position: [spawnPos.x, spawnPos.y, spawnPos.z],
          health: 999, maxHealth: 999, speed: 30,
          rotation: [0, mainCannonRef.current?.rotation.y || 0, 0],
          isDying: false
        });
      }, i * 150));
    }
  };

  const fireBroadside = () => {
    setCurrentAttack('broadside');
    attackStartTime.current = performance.now();
    const side = Math.random() > 0.5 ? 1 : -1;
    if (!groupRef.current) return;
    
    for (let i = 0; i < 3; i++) {
      const zOffset = -10 + i * 8;
      const xOffset = side * (15 + i * 5);
      spawnEnemy({
        id: `bolt_${Date.now()}_${i}`,
        type: 'plasma_bolt',
        position: [
          groupRef.current.position.x + xOffset,
          groupRef.current.position.y + 5,
          groupRef.current.position.z + zOffset
        ],
        health: 1, maxHealth: 1, speed: 18,
        rotation: [0, side * 0.5, 0],
        isDying: false
      });
    }
  };

  const fireHangarSpawn = () => {
    setCurrentAttack('hangar_spawn');
    attackStartTime.current = performance.now();
    playSound('hangar_open');
    materials.hangar.opacity = 1;
    timersRef.current.push(window.setTimeout(() => materials.hangar.opacity = 0.9, 500));
    
    for (let i = 0; i < 4; i++) {
      timersRef.current.push(window.setTimeout(() => {
        spawnEnemy({
          id: `fighter_${Date.now()}_${i}`,
          type: 'tie_fighter',
          position: [enemy.position[0] + (i - 1.5) * 4, enemy.position[1] - 4, enemy.position[2] - 10],
          health: 50000, maxHealth: 50000, speed: 10, isDying: false
        });
      }, i * 250));
    }
  };

  const fireTrackingShot = () => {
    setCurrentAttack('tracking_shot');
    attackStartTime.current = performance.now();
    spawnEnemy({
      id: `homing_${Date.now()}`,
      type: 'homing_missile',
      position: [enemy.position[0], enemy.position[1] + 5, enemy.position[2] - 20],
      health: 2, maxHealth: 2, speed: 8, isDying: false
    });
  };

  const fireMissileBarrage = () => {
    setCurrentAttack('missile_barrage');
    attackStartTime.current = performance.now();
    playSound('missile_volley');
    
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      spawnEnemy({
        id: `missile_${Date.now()}_${i}`,
        type: 'missile',
        position: [
          enemy.position[0] + Math.cos(angle) * 15,
          enemy.position[1] + Math.sin(angle) * 5,
          enemy.position[2] + Math.sin(angle) * 5
        ],
        health: 1, maxHealth: 1, speed: 12 + Math.random() * 6,
        rotation: [0, angle, 0], isDying: false
      });
    }
  };

  const updateDoomsdayCharge = () => {
    const elapsed = (performance.now() - chargeStartTime.current) / 1000;
    const progress = Math.min(elapsed / CONFIG.ATTACK.laserCharge, 1);
    setChargeProgress(progress);
    materials.mainWeapon.emissiveIntensity = progress * 10;
    materials.engine.emissiveIntensity = 4 + progress * 6;
    
    if (progress >= 1) {
      playSound('super_laser');
      spawnEnemy({
        id: `doomsday_${Date.now()}`,
        type: 'doomsday_laser',
        position: [enemy.position[0], enemy.position[1], enemy.position[2] - 36],
        health: 9999, maxHealth: 9999, speed: 0, isDying: false
      });
      setIsCharging(false);
      materials.mainWeapon.emissiveIntensity = 0;
    }
  };

  const spawnShieldOrbs = () => {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      spawnEnemy({
        id: `shield_${enemy.id}_${i}_${Date.now()}`,
        type: 'shield_orb',
        position: [
          enemy.position[0] + Math.cos(angle) * 30,
          enemy.position[1] + Math.sin(angle) * 10,
          enemy.position[2] + Math.sin(angle) * 15
        ],
        health: 200000, maxHealth: 200000, speed: 0, isDying: false
      });
    }
  };

  return (
    <group ref={groupRef} rotation={[0, Math.PI, 0]}>
      {/* 主体舰体 */}
      <mesh geometry={hullGeometry.mesh} castShadow receiveShadow>
        <primitive object={materials.hull} attach="material" />
      </mesh>
      <lineSegments geometry={hullGeometry.edges}>
        <lineBasicMaterial color={COLORS.panel} linewidth={2} />
      </lineSegments>

      {/* 主炮组 - 正视图底部红色发光体 */}
      <group ref={mainCannonRef} position={[0, -1, 35]}>
        <mesh position={[-1.5, 0, 2]} rotation={[Math.PI/2, 0, 0]}>
          <cylinderGeometry args={[0.6, 0.8, 4, 8]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[1.5, 0, 2]} rotation={[Math.PI/2, 0, 0]}>
          <cylinderGeometry args={[0.6, 0.8, 4, 8]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[-1.5, 0, 4]}>
          <sphereGeometry args={[0.8, 8, 8]} />
          <primitive object={isCharging ? materials.weaponHot : materials.mainWeapon} attach="material" />
        </mesh>
        <mesh position={[1.5, 0, 4]}>
          <sphereGeometry args={[0.8, 8, 8]} />
          <primitive object={isCharging ? materials.weaponHot : materials.mainWeapon} attach="material" />
        </mesh>
      </group>

      {/* 侧舷炮列 - 正视图左右红色结构 */}
      {[-1, 1].map(side => (
        <group key={side} position={[side * 22, 6, -5]}>
          {[0, 1, 2].map(i => (
            <mesh key={i} position={[side * i * 2, 0, i * 5]} rotation={[0, side * -0.3, 0]}>
              <boxGeometry args={[2, 1.5, 3]} />
              <primitive object={materials.dark} attach="material" />
              <mesh position={[0, 0, 2]} rotation={[Math.PI/2, 0, 0]}>
                <cylinderGeometry args={[0.4, 0.5, 1.5, 6]} />
                <primitive object={materials.engine} attach="material" />
              </mesh>
            </mesh>
          ))}
        </group>
      ))}

      {/* 主引擎 - 正视图顶部两侧红色发光体 */}
      {[-1, 1].map(side => (
        <group key={side} position={[side * 18, 12, -30]}>
          <mesh position={[0, 0, -2]} rotation={[Math.PI/2, 0, 0]}>
            <cylinderGeometry args={[5, 6, 12, 8]} />
            <primitive object={materials.dark} attach="material" />
          </mesh>
          <mesh position={[0, 0, -8]} rotation={[Math.PI/2, 0, 0]}>
            <circleGeometry args={[5, 16]} />
            <meshBasicMaterial color={COLORS.engineRed} toneMapped={false} />
          </mesh>
          <mesh position={[0, 0, -8.5]} rotation={[Math.PI/2, 0, 0]} scale={[1.2, 1.2, 1]}>
            <circleGeometry args={[5, 16]} />
            <meshBasicMaterial color={COLORS.engineRed} transparent opacity={0.4} />
          </mesh>
        </group>
      ))}

      {/* 机库湾 - 正视图底部中央橙色区域 */}
      <group position={[0, -2, 8]}>
        <mesh>
          <boxGeometry args={[14, 1, 10]} />
          <primitive object={materials.hangar} attach="material" />
        </mesh>
        <mesh position={[-7, 0.5, 0]}>
          <boxGeometry args={[1, 2, 10]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[7, 0.5, 0]}>
          <boxGeometry args={[1, 2, 10]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
      </group>

      {/* 指挥塔 - 正视图顶部中央凸起 */}
      <group position={[0, 16, 5]}>
        <mesh position={[0, 2, 0]}>
          <boxGeometry args={[8, 4, 6]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        <mesh position={[0, 5, -1]}>
          <boxGeometry args={[5, 4, 4]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        <mesh position={[0, 8, -1]}>
          <sphereGeometry args={[1.5, 12, 12]} />
          <primitive object={materials.bridge} attach="material" />
        </mesh>
        <mesh position={[0, 10, -1]}>
          <cylinderGeometry args={[0.1, 0.1, 3, 4]} />
          <primitive object={materials.dark} attach="material" />
        </mesh>
        <mesh position={[-3, 7, 0]}>
          <boxGeometry args={[1, 2, 2]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
        <mesh position={[3, 7, 0]}>
          <boxGeometry args={[1, 2, 2]} />
          <primitive object={materials.hull} attach="material" />
        </mesh>
      </group>

      {/* 散热格栅 - 侧视图细节 */}
      {[-1, 1].map(side => (
        <group key={`grill-${side}`} position={[side * 24, 8, -20]}>
          {[0, 3, 6].map((y, i) => (
            <mesh key={i} position={[0, y - 3, 0]}>
              <boxGeometry args={[0.5, 0.2, 6]} />
              <primitive object={materials.dark} attach="material" />
            </mesh>
          ))}
        </group>
      ))}

      {/* 充能UI */}
      {isCharging && (
        <Billboard position={[0, 25, 0]} follow={true}>
          <mesh scale={[chargeProgress * 15, 1, 1]} position={[-(1-chargeProgress)*7.5, 0, 0]}>
            <planeGeometry args={[15, 1]} />
            <meshBasicMaterial color={0xFF0000} toneMapped={false} />
          </mesh>
          <mesh scale={[15, 1, 0]}>
            <planeGeometry args={[15, 1]} />
            <meshBasicMaterial color={0x330000} wireframe />
          </mesh>
        </Billboard>
      )}

      {/* 护盾 */}
      {isInvulnerable && phase === 2 && (
        <mesh scale={[1.3, 1.3, 1.2]}>
          <boxGeometry args={[CONFIG.SIZE.width, CONFIG.SIZE.height, CONFIG.SIZE.length]} />
          <meshBasicMaterial color={0x00FF44} transparent opacity={0.1} wireframe />
        </mesh>
      )}
    </group>
  );
}