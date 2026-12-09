from math import asin, cos, radians, sin, sqrt


def distance_meters(lat1, lng1, lat2, lng2):
    """Distance between two coordinates in meters (haversine formula)."""
    earth_radius = 6371000
    d_lat = radians(lat2 - lat1)
    d_lng = radians(lng2 - lng1)
    a = (
        sin(d_lat / 2) ** 2
        + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lng / 2) ** 2
    )
    return round(2 * earth_radius * asin(sqrt(a)))