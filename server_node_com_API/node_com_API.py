'''
This program is responsible for handling the communication between the centralized server and the cluster nodes.
A cluster node can hit this API to request or recieve data.
The primary objectives are to:
    1) take in some packet of data from the cluster nodes.
    2) parse the data and push that to wherever is necessary.
'''

# ! because we are working with data, we can use numpy and/or pandas
#### Documentation
# https://numpy.org/doc/
# https://pandas.pydata.org/docs/

# assume that the ESP32 on the cluster node will send an array of data to the central server
# this can just be a 2D array
# The first row can be a list of each of the sensor types in the order that they are found in the array. 
# so essentially, the first row's length will be the number of sensors in the node, and each index's value will be the sensor it represents (ie. camera1, thermal2, presence3)
# From our database we know each individual sensor's placement in the rooms
# Now we can match the each indivudual sub-array to each sensor on our database
# the central server then takes in that data_array and formats it
# ? perhaps it could be useful to format it to a numpy array

# Isaac Sim hits ros -> endpoint
# Microcontroller just hits the endpoint


# *Request API to assign unique identifiers to each sensor

# *Does the ESP32 hit ROS or hit that endpoint

# TODO create a function that will take in some data
def take_in_data(data):
    return

# TODO create a function that will parse that data
def parse_data(data):
    return

# TODO create a function that will push that data to the database
def push_to_database(data):
    return