#!/bin/bash
#SBATCH --job-name=RoomNet_Train
#SBATCH --time=12:00:00          # Increased from 2 hours to 12 hours for the larger dataset
#SBATCH --nodes=1
#SBATCH --ntasks-per-node=1
#SBATCH --cpus-per-task=8
#SBATCH --mem=64G                # Bumped to 64GB to prevent Out-Of-Memory (OOM) errors
#SBATCH --partition=gpu
#SBATCH --gres=gpu:a100:1
#SBATCH --output=training_output_%j.log # Appended %j to attach the Job ID to the log file

# Load required modules
module load GCCcore/11.3.0
module load Python/3.10.4

# Activate environment and run
source /scratch/user/drojas91/adapter/.venv/bin/activate
cd /scratch/user/drojas91/Sixth-Sense-Detection/adapter

# Appended the episodes flag to the execution command
python Train.py --data_dir $SCRATCH/room_fusion_dataset --epochs 50 --batch_size 16 --lr 0.001 --episodes 223
