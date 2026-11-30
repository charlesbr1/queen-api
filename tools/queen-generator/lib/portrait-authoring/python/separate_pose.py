"""Pose admission only: material qualification remains independently required."""
STRATEGY = 'separate-oral-materials-v1'

def separate_strategy(value):
    if value in (None, 'joint-native-materials-v1'):
        return False
    if value != STRATEGY:
        raise ValueError('Unknown oral acquisition strategy')
    return True

def qualified_pose(quality):
    components = quality.get('components', {})
    pose, material = components.get('pose', {}), components.get('material', {})
    if pose.get('status') != 'accepted' or pose.get('reasons') != []:
        return False
    reasons = quality.get('reasons')
    if not isinstance(reasons, list):
        return False
    if quality.get('status') == 'accepted':
        return reasons == []
    return (quality.get('status') == 'rejected' and material.get('status') == 'rejected'
            and len(reasons) > 0 and reasons == material.get('reasons'))
